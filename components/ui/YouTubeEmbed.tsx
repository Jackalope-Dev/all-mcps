'use client';

import { Play } from 'lucide-react';
import { useState } from 'react';

/**
 * Click-to-load YouTube embed for blog posts. Until the reader clicks, the
 * page loads only the video's thumbnail: no player script, no cookies. The
 * click swaps in the youtube-nocookie.com player. The box keeps a fixed 16:9
 * ratio in both states, so nothing shifts. Without JavaScript the facade is a
 * plain link to the video on YouTube.
 */
export function YouTubeEmbed({
  videoId,
  title,
}: {
  videoId: string;
  title: string;
}) {
  const [playing, setPlaying] = useState(false);

  return (
    <div className="video-embed">
      {playing ? (
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1`}
          title={title}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />
      ) : (
        <a
          href={`https://www.youtube.com/watch?v=${videoId}`}
          className="video-embed-facade"
          aria-label={`Play video: ${title}`}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey) return;
            event.preventDefault();
            setPlaying(true);
          }}
        >
          {/* biome-ignore lint/performance/noImgElement: YouTube thumbnail, sized by the 16:9 box. */}
          <img
            src={`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`}
            alt=""
            width={480}
            height={360}
            loading="lazy"
            decoding="async"
          />
          <span className="video-embed-play" aria-hidden="true">
            <Play size={28} fill="currentColor" />
          </span>
          <span className="video-embed-title">{title}</span>
        </a>
      )}
    </div>
  );
}
