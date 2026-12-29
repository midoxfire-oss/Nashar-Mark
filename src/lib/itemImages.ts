import { SCHEMA_LIMITS, type BusinessType } from '../types/shop';
import { getBusinessTypeConfig } from './businessTypes';
import { CHEQUE_PHOTO_MAX_CHARS } from './cheques';

export type ItemImagePresetKey =
  | 'tilapia_nile'
  | 'sea_bream_mullet'
  | 'salmon_steak'
  | 'shrimp_crustaceans'
  | 'calamari_fillet'
  | 'cooked_seafood'
  | 'beef_meat'
  | 'fresh_poultry'
  | 'mixed_grill'
  | 'roasted_chicken'
  | 'sides_salads';

export type ItemImageGroup = 'seafood' | 'meat' | 'poultry' | 'grills' | 'general';

export interface ItemImagePreset {
  key: ItemImagePresetKey;
  group: ItemImageGroup;
  label: string;
  subtitle: string;
  url: string;
  objectClass: string;
}

export const ITEM_IMAGE_PRESETS: ItemImagePreset[] = [
  {
    key: 'mixed_grill',
    group: 'grills',
    label: 'مشويات وكباب وكفتة',
    subtitle: 'كفتة، كباب، ريش، ميكس جريل، طرب',
    url: '/src/assets/images/item_mixed_grill.jpg',
    objectClass: 'object-center',
  },
  {
    key: 'roasted_chicken',
    group: 'poultry',
    label: 'فراخ مشوية وشيش طاووق',
    subtitle: 'فراخ على الفحم، شواية، شيش طاووق',
    url: '/src/assets/images/item_roasted_chicken.jpg',
    objectClass: 'object-center',
  },
  {
    key: 'beef_meat',
    group: 'meat',
    label: 'لحوم طازجة وستيك',
    subtitle: 'كندوز، بتلو، ضاني، ريش، ستيك، مفروم',
    url: '/src/assets/images/item_beef_meat.jpg',
    objectClass: 'object-center',
  },
  {
    key: 'fresh_poultry',
    group: 'poultry',
    label: 'دواجن وبانيه طازج',
    subtitle: 'فراخ كاملة، بانيه، صدور، وراك، دبابيس',
    url: '/src/assets/images/item_fresh_poultry.jpg',
    objectClass: 'object-center',
  },
  {
    key: 'sides_salads',
    group: 'general',
    label: 'سلطات وأرز ومقبلات',
    subtitle: 'سلطة خضراء، طحينة، حمص، أرز، أطباق جانبية',
    url: '/src/assets/images/item_sides_salads.jpg',
    objectClass: 'object-center',
  },
  {
    key: 'tilapia_nile',
    group: 'seafood',
    label: 'بلطي وأسماك نيلية',
    subtitle: 'بلطي، قراميط، بياض، مبروك',
    url: '/src/assets/images/item_tilapia_nile_1797003829829.jpg',
    objectClass: 'object-center',
  },
  {
    key: 'sea_bream_mullet',
    group: 'seafood',
    label: 'بوري ودنيس وبحري',
    subtitle: 'بوري، دنيس، قاروص، بربون، مكرونة',
    url: '/src/assets/images/item_sea_bream_mullet_1797003830375.jpg',
    objectClass: 'object-center',
  },
  {
    key: 'salmon_steak',
    group: 'seafood',
    label: 'سلمون وماكريل وتونة',
    subtitle: 'سلمون، ماكريل، تونة، شرائح ستيك',
    url: '/src/assets/images/item_salmon_steak_1797003830046.jpg',
    objectClass: 'object-center',
  },
  {
    key: 'shrimp_crustaceans',
    group: 'seafood',
    label: 'جمبري وكابوريا',
    subtitle: 'جمبري، كابوريا، استاكوزا، قشريات',
    url: '/src/assets/images/item_shrimp_crustaceans_1797003830802.jpg',
    objectClass: 'object-center',
  },
  {
    key: 'calamari_fillet',
    group: 'seafood',
    label: 'فيليه وسبيط وكاليماري',
    subtitle: 'فيليه مخلي، سبيط، كاليماري، جندوفلي',
    url: '/src/assets/images/item_calamari_fillet_1797003830352.jpg',
    objectClass: 'object-center',
  },
  {
    key: 'cooked_seafood',
    group: 'seafood',
    label: 'وجبات ومشويات بحرية',
    subtitle: 'سمك مشوي ومقلي، طواجن سي فود، وجبات',
    url: '/src/assets/images/item_cooked_seafood_1797003830732.jpg',
    objectClass: 'object-[28%_74%]',
  },
];

const PRESET_BY_URL = new Map(ITEM_IMAGE_PRESETS.map((p) => [p.url, p]));

export function getOrderedImagePresets(businessType?: BusinessType | string | null): ItemImagePreset[] {
  const cfg = getBusinessTypeConfig(businessType);
  const rank = new Map<ItemImageGroup, number>();
  cfg.preferredImageGroups.forEach((g, idx) => rank.set(g, idx));
  return [...ITEM_IMAGE_PRESETS].sort((a, b) => {
    const ra = rank.get(a.group) ?? 99;
    const rb = rank.get(b.group) ?? 99;
    return ra - rb;
  });
}

export function getItemImageObjectClass(imageUrl?: string): string {
  if (!imageUrl) return 'object-center';
  const preset = PRESET_BY_URL.get(imageUrl);
  return preset?.objectClass || 'object-center';
}

export function getItemImagePresetLabel(imageUrl?: string): string | null {
  if (!imageUrl) return null;
  return PRESET_BY_URL.get(imageUrl)?.label || null;
}

export interface AISuggestedImageResult {
  index: number;
  id?: string;
  presetKey: ItemImagePresetKey;
  imageUrl: string;
  presetLabel: string;
  reasonAr: string;
}

export async function suggestItemImagesWithAI(
  items: Array<{ id?: string; name: string; category?: string }>,
  businessType?: BusinessType,
): Promise<AISuggestedImageResult[]> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('لا يوجد اتصال بالإنترنت لتشغيل مطابقة الذكاء الاصطناعي. يمكنك اختيار صورة من المكتبة الجاهزة.');
  }

  const response = await fetch('/api/ai/suggest-item-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items, businessType }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    results?: AISuggestedImageResult[];
    error?: string;
  };

  if (!response.ok) {
    throw new Error(payload.error || 'تعذر اقتراح الصورة بالذكاء الاصطناعي.');
  }

  if (!Array.isArray(payload.results)) {
    throw new Error('لم يتم استلام نتائج صالحة من خدمة الذكاء الاصطناعي.');
  }

  return payload.results;
}

// Shop logo: keep aspect ratio (logos are often wide), cap 400x200, prefer
// PNG so transparency survives; fall back to JPEG on white to fit the cap.
export async function compressShopLogoFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('يرجى اختيار ملف صورة صالح (JPG أو PNG أو WebP).');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const imageEl = new Image();
      imageEl.onload = () => resolve(imageEl);
      imageEl.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
      imageEl.src = objectUrl;
    });
    for (const maxW of [400, 300, 200]) {
      const scale = Math.min(1, maxW / img.width, 200 / img.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('متصفحك لا يدعم ضغط الصور.');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const png = canvas.toDataURL('image/png');
      if (png.length <= SCHEMA_LIMITS.ITEM_IMAGE_URL_MAX) return png;
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (const quality of [0.8, 0.6, 0.45]) {
        const jpg = canvas.toDataURL('image/jpeg', quality);
        if (jpg.length <= SCHEMA_LIMITS.ITEM_IMAGE_URL_MAX) return jpg;
      }
    }
    throw new Error('حجم الشعار كبير جداً بعد الضغط، يرجى اختيار صورة أصغر.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function compressUploadedImageFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('يرجى اختيار ملف صورة صالح (JPG أو PNG أو WebP).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const imageEl = new Image();
      imageEl.onload = () => resolve(imageEl);
      imageEl.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
      imageEl.src = objectUrl;
    });

    const size = 200;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('متصفحك لا يدعم ضغط الصور.');
    }

    const srcMin = Math.min(img.width, img.height);
    const sx = (img.width - srcMin) / 2;
    const sy = (img.height - srcMin) / 2;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(img, sx, sy, srcMin, srcMin, 0, 0, size, size);

    for (const quality of [0.72, 0.56, 0.42]) {
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      if (dataUrl.length <= SCHEMA_LIMITS.ITEM_IMAGE_URL_MAX) {
        return dataUrl;
      }
    }

    throw new Error('حجم الصورة كبير جداً بعد الضغط، يرجى اختيار صورة أصغر.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

// Cheque photo: keep the whole cheque legible (no square crop), cap the
// long side at 1280px and step quality/size down until it fits the stored
// photo cap, so it survives local storage, cloud doc and backups.
export async function compressChequePhotoFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('يرجى اختيار ملف صورة صالح (JPG أو PNG أو WebP).');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const imageEl = new Image();
      imageEl.onload = () => resolve(imageEl);
      imageEl.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
      imageEl.src = objectUrl;
    });
    for (const maxSide of [1280, 1024, 800, 640]) {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('متصفحك لا يدعم ضغط الصور.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.82, 0.68, 0.54, 0.42]) {
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        if (dataUrl.length <= CHEQUE_PHOTO_MAX_CHARS) return dataUrl;
      }
    }
    throw new Error('حجم صورة الشيك كبير جداً بعد الضغط. صوّر الشيك من مسافة أقرب أو اختر صورة أصغر.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
