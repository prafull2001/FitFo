'use client';

import React from 'react';
import { content } from '@/lib/content';

export default function WhoItsFor() {
  return (
    <section id="audience" className="relative py-24 border-b border-borderSoft">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-8">
        <div className="mb-16 max-w-2xl">
          <span className="text-xs font-mono uppercase tracking-[0.16em] text-culinGreen mb-4 block">
            {content.audience.label}
          </span>
          <h2 className="text-4xl md:text-5xl lg:text-6xl text-culinText leading-tight mb-4">
            {content.audience.title}
          </h2>
          <p className="text-lg text-culinMuted leading-relaxed">
            {content.audience.subtitle}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-borderSoft">
          {content.audience.cards.map((card, index) => (
            <div
              key={card.title}
              className={`relative bg-culinCard/50 backdrop-blur-sm p-8 hover:bg-culinCard/80 transition-colors ${
                index === 0 ? 'lg:col-span-1' : ''
              }`}
            >
              <div className="absolute top-0 left-0 w-0 h-0 border-t-[10px] border-t-culinGreen border-r-[10px] border-r-transparent" />
              <h3 className="text-xl text-culinText mb-3">{card.title}</h3>
              <p className="text-culinMuted leading-relaxed text-sm">{card.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
