'use client';

import { useEffect, useRef, useState } from 'react';
import api from '@/lib/api';
import { formatCurrency, cn } from '@/lib/utils';
import type { Product, Category } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Modal } from '@/components/ui/modal';
import { ImagePlus, X } from 'lucide-react';
import toast from 'react-hot-toast';

const EMPTY_FORM = {
  name: '', category_id: '', price: '', kind: 'service', service_duration_minutes: '30',
  sku: '', stock_quantity: '', low_stock_threshold: '5', track_inventory: false,
  tax_type: 'none', tax_rate: '0',
};

const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif';

// Admin photos live at /cixnails/uploads/<file>, catalog photos at
// /cixnails/services/<key>.webp. Both are resolved from products.image_key by
// the backend (see resolveProductImage), but the admin panel builds the URL
// locally so the table can render straight from the list response.
function imageUrlFor(product: Product): string | null {
  if (!product.image_key) return null;
  const key = product.image_key.replace(/^\/+/, '');
  return key.startsWith('uploads/') ? `/cixnails/${key}` : `/cixnails/services/${key}.webp`;
}

async function uploadImage(id: string, file: File) {
  const data = new FormData();
  data.append('image', file);
  // Don't set Content-Type: the browser must add the multipart boundary.
  return api.post(`/products/${id}/image`, data);
}

export default function ServicesPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  // Preview in the modal: a fresh file, else the image already on the record.
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [pendingImage, setPendingImage] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const previewUrl = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [p, c] = await Promise.all([api.get('/products'), api.get('/categories')]);
      if (cancelled) return;
      setProducts(p.data.products);
      setCategories(c.data.categories);
    })();
    return () => { cancelled = true; };
  }, []);

  // Revoke blob previews when the modal closes so they don't leak memory.
  useEffect(() => {
    if (!open && previewUrl.current) {
      URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = null;
    }
  }, [open]);

  function setPreview(url: string | null) {
    if (previewUrl.current && url !== previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = url && url.startsWith('blob:') ? url : null;
    setImagePreview(url);
  }

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setPreview(null);
    setPendingImage(null);
    setOpen(true);
  }

  function openEdit(p: Product) {
    setEditing(p);
    setForm({
      name: p.name, category_id: p.category_id || '', price: String(p.price), kind: p.kind,
      service_duration_minutes: String(p.service_duration_minutes || 30),
      sku: p.sku || '', stock_quantity: String(p.stock_quantity), low_stock_threshold: String(p.low_stock_threshold),
      track_inventory: p.track_inventory === 1, tax_type: p.tax_type, tax_rate: String(p.tax_rate),
    });
    setPreview(imageUrlFor(p));
    setPendingImage(null);
    setOpen(true);
  }

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-picking the same file
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      toast.error('La imagen pesa más de 5 MB');
      return;
    }
    if (!ACCEPT.split(',').includes(file.type)) {
      toast.error('Usa una imagen JPG, PNG, WEBP o GIF');
      return;
    }
    setPendingImage(file);
    setPreview(URL.createObjectURL(file));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const isService = form.kind === 'service';
    const payload = {
      name: form.name,
      category_id: form.category_id || null,
      price: Number(form.price),
      kind: form.kind,
      service_duration_minutes: isService ? Number(form.service_duration_minutes) || 0 : 0,
      sku: !isService ? form.sku || null : null,
      track_inventory: !isService && form.track_inventory,
      stock_quantity: !isService ? Number(form.stock_quantity) || 0 : 0,
      low_stock_threshold: !isService ? Number(form.low_stock_threshold) || 5 : 5,
      tax_type: form.tax_type,
      tax_rate: Number(form.tax_rate) || 0,
    };

    setUploading(true);
    try {
      if (editing) {
        await api.put(`/products/${editing.id}`, payload);
        if (pendingImage) await uploadImage(editing.id, pendingImage);
        toast.success('Guardado');
      } else {
        const { data } = await api.post('/products', payload);
        const newId = data?.product?.id;
        if (pendingImage && newId) {
          // Photo lives in its own endpoint so the previous upload can be
          // garbage-collected; if it fails the service is still created.
          try {
            await uploadImage(newId, pendingImage);
          } catch (err: any) {
            toast.error(`Servicio creado, pero la foto falló: ${err?.response?.data?.error || 'error'}`);
          }
        }
        toast.success('Creado');
      }
      setOpen(false);
      setPendingImage(null);
      setPreview(null);
      load();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Error al guardar');
    } finally {
      setUploading(false);
    }
  }

  async function load() {
    const [p, c] = await Promise.all([api.get('/products'), api.get('/categories')]);
    setProducts(p.data.products);
    setCategories(c.data.categories);
  }

  async function handleUploadPhoto(p: Product) {
    const input = document.getElementById(`photo-${p.id}`) as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      await uploadImage(p.id, file);
      toast.success('Foto actualizada');
      load();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'No se pudo subir la foto');
    } finally {
      setUploading(false);
      if (input) input.value = '';
    }
  }

  async function handleRemovePhoto(p: Product) {
    if (!confirm('¿Quitar la foto de este servicio? Volverá al icono de categoría.')) return;
    try {
      await api.delete(`/products/${p.id}/image`);
      toast.success('Foto removida');
      load();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'No se pudo quitar la foto');
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('Eliminar este item?')) return;
    await api.delete(`/products/${id}`);
    load();
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-xl font-semibold">Servicios</h1>
        <Button onClick={openCreate}>
          <ImagePlus className="h-4 w-4" /> Agregar
        </Button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
        <table className="w-full text-sm">
          <thead className="bg-[var(--secondary)] text-left">
            <tr>
              <th className="p-3">Foto</th>
              <th className="p-3">Nombre</th>
              <th className="p-3">Tipo</th>
              <th className="p-3">Categoria</th>
              <th className="p-3">Precio</th>
              <th className="p-3">Detalles</th>
              <th className="p-3"></th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id} className="border-t border-[var(--border)] hover:bg-[var(--secondary)]">
                <td className="p-3">
                  {imageUrlFor(p) ? (
                    <img
                      src={imageUrlFor(p)!}
                      alt=""
                      loading="lazy"
                      className="h-12 w-12 rounded-lg object-cover"
                      onError={(e) => { (e.target as HTMLImageElement).style.opacity = '0.15'; }}
                    />
                  ) : (
                    <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-[var(--secondary)] text-xs text-[var(--muted-foreground)]">—</span>
                  )}
                </td>
                <td className="p-3 font-medium">{p.name}</td>
                <td className="p-3">
                  <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium', p.kind === 'service' ? 'bg-pink-100 text-pink-800' : 'bg-green-100 text-green-800')}>
                    {p.kind === 'service' ? 'servicio' : 'producto'}
                  </span>
                </td>
                <td className="p-3">{p.category?.name || '—'}</td>
                <td className="p-3">{formatCurrency(p.price)}</td>
                <td className="p-3 text-[var(--muted-foreground)]">
                  {p.kind === 'service' ? `${p.service_duration_minutes} min` : (p.track_inventory === 1 ? `Stock: ${p.stock_quantity}` : '—')}
                </td>
                <td className="p-3">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <label className="text-sm underline cursor-pointer">
                      Foto
                      <input
                        id={`photo-${p.id}`}
                        type="file"
                        accept={ACCEPT}
                        className="hidden"
                        disabled={uploading}
                        onChange={() => handleUploadPhoto(p)}
                      />
                    </label>
                    <button
                      className="text-sm underline text-red-600 disabled:opacity-40"
                      onClick={() => handleRemovePhoto(p)}
                      disabled={!p.image_key || uploading}
                    >
                      Quitar foto
                    </button>
                    <button className="text-sm underline" onClick={() => openEdit(p)}>Editar</button>
                    <button className="text-sm underline text-red-600" onClick={() => handleDelete(p.id)}>Eliminar</button>
                  </div>
                </td>
              </tr>
            ))}
            {products.length === 0 && (
              <tr><td colSpan={7} className="p-6 text-center text-[var(--muted-foreground)]">Nada por aqui todavia</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title={editing ? 'Editar item' : 'Agregar servicio o producto'}>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <Label>Tipo</Label>
            <Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              <option value="service">Servicio (ejecutado por una profesional)</option>
              <option value="retail">Producto (vendido en el mostrador)</option>
            </Select>
          </div>
          <div>
            <Label>Nombre</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>

          <div className="flex items-start gap-3">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--secondary)]">
              {imagePreview ? (
                <img src={imagePreview} alt="" className="h-full w-full object-cover" />
              ) : (
                <ImagePlus className="h-6 w-6 text-[var(--muted-foreground)]" />
              )}
            </div>
            <div className="flex flex-col gap-1.5 text-xs text-[var(--muted-foreground)]">
              <span>Foto del servicio (opcional)</span>
              <label className="w-fit underline cursor-pointer">
                {pendingImage ? 'Cambiar imagen' : 'Subir imagen'}
                <input type="file" accept={ACCEPT} className="hidden" onChange={onFileChange} />
              </label>
              {imagePreview && (
                <button
                  type="button"
                  className="flex w-fit items-center gap-1 text-red-600 underline"
                  onClick={() => { setPreview(null); setPendingImage(null); }}
                >
                  <X className="h-3 w-3" /> Quitar foto
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Categoria</Label>
              <Select value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
                <option value="">Ninguna</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </div>
            <div>
              <Label>Precio</Label>
              <Input type="number" step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} required />
            </div>
          </div>

          {form.kind === 'service' ? (
            <div>
              <Label>Duracion (minutos)</Label>
              <Input type="number" value={form.service_duration_minutes} onChange={(e) => setForm({ ...form, service_duration_minutes: e.target.value })} required />
            </div>
          ) : (
            <>
              <div>
                <Label>SKU</Label>
                <Input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} />
              </div>
              <div className="flex items-center gap-2">
                <input type="checkbox" id="track_inventory" checked={form.track_inventory} onChange={(e) => setForm({ ...form, track_inventory: e.target.checked })} />
                <Label htmlFor="track_inventory" className="!mb-0">Controlar stock</Label>
              </div>
              {form.track_inventory && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label>Cantidad en stock</Label>
                    <Input type="number" value={form.stock_quantity} onChange={(e) => setForm({ ...form, stock_quantity: e.target.value })} />
                  </div>
                  <div>
                    <Label>Alerta de stock bajo debajo de</Label>
                    <Input type="number" value={form.low_stock_threshold} onChange={(e) => setForm({ ...form, low_stock_threshold: e.target.value })} />
                  </div>
                </div>
              )}
            </>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Tipo de impuesto</Label>
              <Select value={form.tax_type} onChange={(e) => setForm({ ...form, tax_type: e.target.value })}>
                <option value="none">Ninguno</option>
                <option value="inclusive">Incluido</option>
                <option value="exclusive">Excluido</option>
              </Select>
            </div>
            <div>
              <Label>Alicuota %</Label>
              <Input type="number" step="0.01" value={form.tax_rate} onChange={(e) => setForm({ ...form, tax_rate: e.target.value })} disabled={form.tax_type === 'none'} />
            </div>
          </div>
          {form.kind === 'service' && (
            <p className="text-xs text-[var(--muted-foreground)]">Los servicios se gravan con la alicuota fija de la tienda, independientemente de este campo — ver Configuracion → Impuestos.</p>
          )}
          <Button type="submit" className="w-full" disabled={uploading}>
            {uploading ? 'Guardando...' : editing ? 'Guardar cambios' : 'Crear'}
          </Button>
        </form>
      </Modal>
    </div>
  );
}