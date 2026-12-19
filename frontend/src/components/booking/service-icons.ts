'use client';

import type { BookingService } from '@/lib/booking-types';
import { money, serviceCopy, t, type Lang } from '@/lib/i18n';

const ICON_DIR = '/cixnails/icons/';

// Embossed rosewood icons derived from the CIX Nail Artist logo. The `icon`
// field on a service/category is the key to pick one of these.
export const categoryIconMap: Record<string, string> = {
  manicura: 'manicure',
  pedicura: 'pedicure',
  gel: 'gel',
  acrilico: 'acrylic',
  francesas: 'french',
  decoracion: 'decoracion',
  combo: 'combo',
  destacados: 'combo',
  // Method icons for a service thumbnail when the product row has no icon
  // of its own — category icons belong on section headings, so a service
  // never renders a second "Manicura" glyph beside its own photo.
  'manicura + pedicura': 'combo',
};

/** Icon key for a service, derived from its category when the product row
 *  has no icon of its own. Category icons are meant for section headings,
 *  so a service named "Manicura Gel" should not render as a second
 *  "Manicura" glyph next to its own photo. */
export function serviceIconKey(category?: string | null, explicit?: string | null): string | null {
  if (explicit) return explicit;
  if (!category) return null;
  const lower = category.toLowerCase().trim();
  if (lower.includes('combo') || lower.includes('manicura + pedicura') || lower.includes('manos y pies')) {
    return 'combo';
  }
  if (lower.includes('pedicura')) return 'pedicure';
  if (lower.includes('manicura')) return 'manicure';
  return null;
}

/** Logo-derived icon URL for a category/service icon key. */
export function iconUrl(key?: string | null): string | null {
  if (!key) return null;
  const name = categoryIconMap[key] ?? key;
  return `${ICON_DIR}${name}.svg`;
}
