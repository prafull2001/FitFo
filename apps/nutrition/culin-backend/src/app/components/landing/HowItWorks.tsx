'use client';

import React from 'react';
import { content } from '@/lib/content';

export default function HowItWorks() {
  return (
    <section id="how-it-works" className="relative py-24 border-b border-borderSoft">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-8">
        <div className="mb-16 max-w-2xl">
          <span className="text-xs font-mono uppercase tracking-[0.16em] text-culinGreen mb-4 block">
            {content.howItWorks.label}
          </span>
          <h2 className="text-4xl md:text-5xl lg:text-6xl text-culinText leading-tight mb-4">
            {content.howItWorks.title}
          </h2>
          <p className="text-lg text-culinMuted leading-relaxed">
            {content.howItWorks.subtitle}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-px bg-borderSoft">
          {content.howItWorks.steps.map((step) => (
            <div
              key={step.step}
              className="relative bg-culinCard/50 backdrop-blur-sm p-10 group hover:bg-culinCard/80 transition-colors"
            >
              <div className="absolute top-0 left-0 w-0 h-0 border-t-[12px] border-t-culinGreen border-r-[12px] border-r-transparent" />
              <span className="text-5xl font-mono text-culinGreen/30 mb-6 block group-hover:text-culinGreen/50 transition-colors">
                {step.step}
              </span>
              <h3 className="text-xl md:text-2xl text-culinText mb-4 leading-snug">
                {step.title}
              </h3>
              <p className="text-culinMuted leading-relaxed">{step.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
