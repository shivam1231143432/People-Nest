export const BRAND_LOGOS = {
  fullEmblem: '/assets/aistudio/abc1da5d-1a2a-4841-bb56-1ed63d6de66f__1__c5b38f94.png',
  stackedMark: '/assets/aistudio/Capture.JPG_ceb39623.jpeg',
  horizontalWordmark: '/assets/aistudio/BIMACE_LOGO_2.jpg_59eee840.jpeg',
} as const;

let cachedWordmarkDataUrl: string | null = null;
let wordmarkLoadPromise: Promise<string | null> | null = null;

export function getCachedBrandWordmarkDataUrl(): string | null {
  return cachedWordmarkDataUrl;
}

export function preloadBrandWordmarkDataUrl(): Promise<string | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (cachedWordmarkDataUrl) return Promise.resolve(cachedWordmarkDataUrl);
  if (wordmarkLoadPromise) return wordmarkLoadPromise;

  wordmarkLoadPromise = fetch(BRAND_LOGOS.horizontalWordmark)
    .then((res) => (res.ok ? res.blob() : null))
    .then(
      (blob) =>
        new Promise<string | null>((resolve) => {
          if (!blob) {
            resolve(null);
            return;
          }
          const reader = new FileReader();
          reader.onloadend = () => {
            const result = typeof reader.result === 'string' ? reader.result : null;
            if (result && result.startsWith('data:image/')) {
              cachedWordmarkDataUrl = result;
              resolve(result);
            } else {
              resolve(null);
            }
          };
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(blob);
        })
    )
    .catch(() => null);

  return wordmarkLoadPromise;
}

if (typeof window !== 'undefined') {
  void preloadBrandWordmarkDataUrl();
}
