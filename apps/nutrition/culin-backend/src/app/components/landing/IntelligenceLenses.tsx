'use client';

import React from 'react';
import { FlaskConical, Globe, Network } from 'lucide-react';
import { content } from '@/lib/content';

const iconMap = {
  flask: FlaskConical,
  globe: Globe,
  network: Network,
} as const;

export default function IntelligenceLenses() {
  return (
    <section id="intelligence" className="relative py-24 border-b border-borderSoft">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-8">
        <div className="mb-16 max-w-2xl">
          <span className="text-xs font-mono uppercase tracking-[0.16em] text-culinGreen mb-4 block">
            {content.intelligence.label}
          </span>
          <h2 className="text-4xl md:text-5xl lg:text-6xl text-culinText leading-tight mb-4">
            {content.intelligence.title}
          </h2>
          <p className="text-lg text-culinMuted leading-relaxed">
            {content.intelligence.subtitle}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {content.intelligence.lenses.map((lens) => {
            const Icon = iconMap[lens.icon as keyof typeof iconMap];
            return (
              <div
                key={lens.id}
                className="relative bg-culinCard/50 backdrop-blur-sm border border-borderSoft rounded-2xl p-8 hover:border-culinGreen/40 transition-all duration-300 group"
              >
                <div className="w-12 h-12 rounded-xl bg-culinGreen/10 flex items-center justify-center mb-6 group-hover:bg-culinGreen/20 transition-colors">
                  <Icon className="w-6 h-6 text-culinGreen" />
                </div>
                <h3 className="text-2xl text-culinText mb-3">{lens.title}</h3>
                <p className="text-culinMuted leading-relaxed">{lens.description}</p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
