'use client';

import React from 'react';
import { ExternalLink } from 'lucide-react';
import { parseReviewVideoUrl } from '@/lib/reviews/videoEmbed';

interface ReviewVideoPlayerProps {
  url?: string | null;
  title?: string;
  className?: string;
}

export function ReviewVideoPlayer({ url, title = 'Customer review video', className = '' }: ReviewVideoPlayerProps) {
  const parsed = parseReviewVideoUrl(url);
  if (!parsed) return null;

  return (
    <div className={`space-y-1.5 ${className}`}>
      <div
        className={`relative w-full overflow-hidden rounded-xl border border-[#E8E2E7] bg-black ${
          parsed.isVertical ? 'aspect-9/16 max-h-[320px] mx-auto' : 'aspect-video'
        }`}
      >
        <iframe
          src={parsed.embedUrl}
          title={title}
          className="absolute inset-0 w-full h-full border-0"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
        />
      </div>
      <div className="flex items-center justify-between text-[10px] text-[#6D6670]">
        <span className="uppercase font-bold tracking-wider">
          {parsed.platform === 'youtube' ? 'YouTube Video' : 'Facebook Video'}
        </span>
        <a
          href={parsed.originalUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-[#B83B63] hover:underline font-medium"
        >
          <span>Open</span>
          <ExternalLink className="w-2.5 h-2.5" />
        </a>
      </div>
    </div>
  );
}
