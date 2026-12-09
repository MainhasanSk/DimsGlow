export type VideoPlatform = 'youtube' | 'facebook';

export interface ParsedVideoEmbed {
  platform: VideoPlatform;
  embedUrl: string;
  originalUrl: string;
  isVertical: boolean;
}

/**
 * Parses a YouTube or Facebook video URL into an embeddable iframe URL.
 * Returns null if the URL is not a recognized YouTube or Facebook video link.
 */
export function parseReviewVideoUrl(rawUrl?: string | null): ParsedVideoEmbed | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let url: URL;
  try {
    url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, '');

  // YouTube
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
    let videoId = '';
    let isVertical = false;

    if (host === 'youtu.be') {
      videoId = url.pathname.split('/').filter(Boolean)[0] || '';
    } else if (url.pathname.startsWith('/shorts/')) {
      videoId = url.pathname.split('/')[2] || '';
      isVertical = true;
    } else if (url.pathname.startsWith('/embed/')) {
      videoId = url.pathname.split('/')[2] || '';
    } else if (url.pathname.startsWith('/live/')) {
      videoId = url.pathname.split('/')[2] || '';
    } else {
      videoId = url.searchParams.get('v') || '';
    }

    if (!videoId) return null;

    return {
      platform: 'youtube',
      embedUrl: `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?rel=0`,
      originalUrl: url.toString(),
      isVertical,
    };
  }

  // Facebook
  if (
    host === 'facebook.com' ||
    host === 'm.facebook.com' ||
    host === 'web.facebook.com' ||
    host === 'fb.watch' ||
    host === 'fb.com'
  ) {
    const isVertical =
      url.pathname.includes('/reel/') || url.pathname.includes('/share/r/');
    return {
      platform: 'facebook',
      embedUrl: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url.toString())}&show_text=false&t=0`,
      originalUrl: url.toString(),
      isVertical,
    };
  }

  return null;
}
