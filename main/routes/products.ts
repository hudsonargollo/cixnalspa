import { Router, Request, Response } from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import * as fs from 'fs';
import * as path from 'path';
import { getDatabase, now } from '../db';
import { resolveDataDir } from '../paths';
import { resolveProductImage } from '../services/booking';

const router = Router();

// ── Service photos ─────────────────────────────────────────────────────────
// Admin-uploaded photos live in <data dir>/uploads/ and are served by the
// server at /cixnails/uploads/<file>. Stored in products.image_key with an
// "uploads/" prefix so it stays distinguishable from the shipped catalog files
// in frontend/public/cixnails/services/<key>.webp (which have no prefix).

const UPLOAD_DIR = path.join(resolveDataDir(), 'uploads');
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

// Extensions are allowlisted so the static file server can never hand out an
// executable/SVG/HTML file from this directory (same-origin XSS).
const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  // Reject via cb(null, false) instead of throwing: multer treats a thrown
  // error as a request failure and Express answers 500. A plain false lets
  // the handler below return the correct 400.
  fileFilter: (_req, file, cb) => {
    if (!EXT_BY_MIME[file.mimetype]) return cb(null, false);
    cb(null, true);
  },
});

function looksLikeImage(buffer: Buffer, mime: string): boolean {
  const sigs: Record<string, number[]> = {
    'image/jpeg': [0xff, 0xd8, 0xff],
    'image/png': [0x89, 0x50, 0x4e, 0x47],
    'image/gif': [0x47, 0x49, 0x46, 0x38],
    'image/webp': [0x52, 0x49, 0x46, 0x46],
  };
  const sig = sigs[mime];
  if (!sig) return false;
  return sig.every((byte, i) => (buffer[i] ?? 0) === byte) && (mime !== 'image/webp' || buffer.toString('ascii', 8, 12) === 'WEBP');
}

function saveUpload(buffer: Buffer, mime: string): string {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const filename = `${uuidv4()}.${EXT_BY_MIME[mime]}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), buffer);
  return `uploads/${filename}`;
}

// Deletes the stored file when the key points into our uploads dir. Catalog
// files under frontend/public are shipped with the app and are never removed.
function deleteStoredImage(imageKey: string | null | undefined): void {
  if (!imageKey || !imageKey.startsWith('uploads/')) return;
  const filename = path.basename(imageKey);
  if (filename !== imageKey.slice('uploads/'.length)) return; // path traversal guard
  try {
    fs.unlinkSync(path.join(UPLOAD_DIR, filename));
  } catch {
    // already gone — not an error
  }
}

router.get('/', (req: Request, res: Response) => {
  try {
    const db = getDatabase();
    let query = 'SELECT * FROM products WHERE deleted_at IS NULL';
    const params: any[] = [];

    if (req.query.category_id) { query += ' AND category_id = ?'; params.push(req.query.category_id); }
    if (req.query.active === 'true' || req.query.active === '1') query += ' AND is_active = 1';
    if (req.query.kind) { query += ' AND kind = ?'; params.push(req.query.kind); }
    if (req.query.search) {
      query += ' AND (name LIKE ? OR sku LIKE ?)';
      const s = `%${req.query.search}%`;
      params.push(s, s);
    }
    if (req.query.low_stock === 'true') query += ' AND track_inventory = 1 AND stock_quantity <= low_stock_threshold';

    query += ' ORDER BY sort_order, name';

    const products = db.prepare(query).all(...params).map((product: any) => {
      const category = db.prepare('SELECT * FROM categories WHERE id = ?').get(product.category_id);
      const addonGroupIds = db.prepare('SELECT addon_group_id FROM addon_group_product WHERE product_id = ?').all(product.id).map((r: any) => r.addon_group_id);
      const addonGroups = addonGroupIds.length > 0
        ? db.prepare(`SELECT * FROM addon_groups WHERE id IN (${addonGroupIds.map(() => '?').join(',')})`).all(...addonGroupIds)
        : [];
      const addonGroupsWithAddons = addonGroups.map((group: any) => ({ ...group, addons: db.prepare('SELECT * FROM addons WHERE addon_group_id = ?').all(group.id) }));
      return { ...product, category, addon_groups: addonGroupsWithAddons };
    });

    res.json({ products });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/:id', (req: Request, res: Response) => {
  try {
    const db = getDatabase();
    const product = db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
    if (!product) return res.status(404).json({ error: 'Product not found' });

    const category = db.prepare('SELECT * FROM categories WHERE id = ?').get((product as any).category_id);
    const addonGroupIds = db.prepare('SELECT addon_group_id FROM addon_group_product WHERE product_id = ?').all(req.params.id).map((r: any) => r.addon_group_id);
    const addonGroups = addonGroupIds.length > 0
      ? db.prepare(`SELECT * FROM addon_groups WHERE id IN (${addonGroupIds.map(() => '?').join(',')})`).all(...addonGroupIds)
      : [];
    const addonGroupsWithAddons = addonGroups.map((group: any) => ({ ...group, addons: db.prepare('SELECT * FROM addons WHERE addon_group_id = ?').all(group.id) }));

    res.json({ product: { ...product, category, addonGroups: addonGroupsWithAddons } });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/', (req: Request, res: Response) => {
  try {
    const {
      category_id, name, sku, description, price, cost_price,
      tax_type, tax_rate, track_inventory, stock_quantity, low_stock_threshold,
      is_active, sort_order, cb_percent, tags, addon_group_ids,
      kind, service_duration_minutes,
    } = req.body;

    if (!name || price === undefined) return res.status(400).json({ error: 'Name and price are required' });

    const db = getDatabase();
    const id = uuidv4();
    db.prepare(`
      INSERT INTO products (id, category_id, name, sku, description, price, cost,
        tax_type, tax_rate, track_inventory, stock_quantity, low_stock_threshold,
        is_active, sort_order, cb_percent, tags, kind, service_duration_minutes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, category_id || null, name, sku || null, description || null, price, cost_price || 0,
      tax_type || 'none', tax_rate || 0,
      track_inventory ? 1 : 0, stock_quantity || 0, low_stock_threshold || 0,
      is_active !== false ? 1 : 0,
      sort_order || 0, cb_percent || 0, JSON.stringify(tags || []),
      kind || 'service', service_duration_minutes || 0,
      now(), now()
    );

    if (addon_group_ids && addon_group_ids.length > 0) {
      const insertAgp = db.prepare('INSERT INTO addon_group_product (addon_group_id, product_id) VALUES (?, ?)');
      for (const agId of addon_group_ids) insertAgp.run(agId, id);
    }

    res.status(201).json({ product: db.prepare('SELECT * FROM products WHERE id = ?').get(id) });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/:id', (req: Request, res: Response) => {
  try {
    const db = getDatabase();
    const product = db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
    if (!product) return res.status(404).json({ error: 'Product not found' });

    const {
      category_id, name, sku, description, price, cost_price,
      tax_type, tax_rate, track_inventory, stock_quantity, low_stock_threshold,
      is_active, sort_order, cb_percent, tags, addon_group_ids,
      kind, service_duration_minutes,
    } = req.body;

    db.prepare(`
      UPDATE products SET
        category_id = COALESCE(?, category_id), name = COALESCE(?, name),
        sku = COALESCE(?, sku), description = COALESCE(?, description), price = COALESCE(?, price),
        cost = COALESCE(?, cost), tax_type = COALESCE(?, tax_type), tax_rate = COALESCE(?, tax_rate),
        track_inventory = COALESCE(?, track_inventory),
        stock_quantity = COALESCE(?, stock_quantity), low_stock_threshold = COALESCE(?, low_stock_threshold),
        is_active = COALESCE(?, is_active), sort_order = COALESCE(?, sort_order),
        cb_percent = COALESCE(?, cb_percent), tags = COALESCE(?, tags),
        kind = COALESCE(?, kind), service_duration_minutes = COALESCE(?, service_duration_minutes),
        updated_at = ?
      WHERE id = ?
    `).run(
      category_id, name, sku, description, price, cost_price,
      tax_type, tax_rate,
      track_inventory ? 1 : track_inventory === 0 ? 0 : null,
      stock_quantity, low_stock_threshold,
      is_active !== undefined ? (is_active ? 1 : 0) : null,
      sort_order, cb_percent,
      tags ? JSON.stringify(tags) : null,
      kind, service_duration_minutes,
      now(), req.params.id
    );

    if (addon_group_ids !== undefined) {
      db.prepare('DELETE FROM addon_group_product WHERE product_id = ?').run(req.params.id);
      if (addon_group_ids && addon_group_ids.length > 0) {
        const insertAgp = db.prepare('INSERT INTO addon_group_product (addon_group_id, product_id) VALUES (?, ?)');
        for (const agId of addon_group_ids) insertAgp.run(agId, req.params.id);
      }
    }

    res.json({ product: db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id) });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/:id', (req: Request, res: Response) => {
  try {
    const db = getDatabase();
    if (!db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL').get(req.params.id)) {
      return res.status(404).json({ error: 'Product not found' });
    }
    db.prepare('UPDATE products SET deleted_at = ? WHERE id = ?').run(now(), req.params.id);
    res.json({ message: 'Product deleted' });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/:id/stock', (req: Request, res: Response) => {
  try {
    const { action, quantity } = req.body;
    if (!action || quantity === undefined) return res.status(400).json({ error: 'Action and quantity are required' });
    if (!['set', 'increase', 'decrease'].includes(action)) return res.status(400).json({ error: 'Invalid action. Use: set, increase, decrease' });

    const db = getDatabase();
    const product = db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as any;
    if (!product) return res.status(404).json({ error: 'Product not found' });

    let newQuantity = 0;
    if (action === 'set') newQuantity = quantity;
    else if (action === 'increase') newQuantity = product.stock_quantity + quantity;
    else { newQuantity = product.stock_quantity - quantity; if (newQuantity < 0) return res.status(400).json({ error: 'Insufficient stock' }); }

    db.prepare('UPDATE products SET stock_quantity = ?, updated_at = ? WHERE id = ?').run(newQuantity, now(), req.params.id);
    res.json({ product: db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id) });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/:id/image', upload.single('image'), (req: Request, res: Response) => {
  try {
    const file = (req as Request & { file?: { buffer: Buffer; mimetype: string } }).file;
    if (!file) return res.status(400).json({ error: 'Se requiere una imagen válida (JPG, PNG, WEBP o GIF)' });

    // Multer forwards fileFilter errors as a generic error; re-check the real
    // bytes so a spoofed Content-Type can't slip through.
    if (!looksLikeImage(file.buffer, file.mimetype)) {
      return res.status(400).json({ error: 'El archivo no es una imagen válida' });
    }

    const db = getDatabase();
    const product = db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as any;
    if (!product) return res.status(404).json({ error: 'Product not found' });

    const oldKey = product.image_key;
    const key = saveUpload(file.buffer, file.mimetype);
    db.prepare('UPDATE products SET image_key = ?, updated_at = ? WHERE id = ?').run(key, now(), req.params.id);

    deleteStoredImage(oldKey); // clean up the previous upload, if any

    res.json({
      image_key: key,
      image_url: `/cixnails/${key}`,
      product: db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id),
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/:id/image', (req: Request, res: Response) => {
  try {
    const db = getDatabase();
    const product = db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as any;
    if (!product) return res.status(404).json({ error: 'Product not found' });

    const oldKey = product.image_key;
    deleteStoredImage(oldKey);
    db.prepare('UPDATE products SET image_key = NULL, updated_at = ? WHERE id = ?').run(now(), req.params.id);

    res.json({ image_key: null });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

export const productRoutes: Router = router;
