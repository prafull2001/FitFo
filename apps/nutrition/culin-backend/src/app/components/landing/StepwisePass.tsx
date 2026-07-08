'use client';

import React from 'react';
import { content } from '@/lib/content';

export default function StepwisePass() {
  return (
    <section id="balance" className="relative py-24 border-b border-borderSoft">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-16 items-center">
          <div>
            <span className="text-xs font-mono uppercase tracking-[0.16em] text-culinGreen mb-4 block">
              {content.balance.label}
            </span>
            <h2 className="text-4xl md:text-5xl text-culinText leading-tight mb-4">
              {content.balance.title}
            </h2>
            <p className="text-lg text-culinMuted leading-relaxed mb-8">
              {content.balance.subtitle}
            </p>

            <div className="flex flex-wrap gap-2">
              {content.balance.dimensions.map((dim) => (
                <span
                  key={dim}
                  className="px-4 py-2 rounded-full border border-borderSoft text-sm text-culinMuted font-mono uppercase tracking-wider"
                >
                  {dim}
                </span>
              ))}
            </div>
          </div>

          <div className="relative">
            <div className="bg-culinCard/80 backdrop-blur-sm border border-borderSoft rounded-2xl p-8">
              <div className="flex items-center gap-2 mb-6">
                <div className="w-2 h-2 rounded-full bg-culinGreen animate-pulse" />
                <span className="text-xs font-mono uppercase tracking-[0.16em] text-culinGreen">
                  Balance Check
                </span>
              </div>

              <div className="space-y-4 mb-8">
                {content.balance.dimensions.map((dim, i) => (
                  <div key={dim} className="flex items-center gap-4">
                    <span className="text-xs font-mono text-culinMuted w-14">{dim}</span>
                    <div className="flex-1 h-2 bg-culinBg rounded-full overflow-hidden">
                      <div
                        className="h-full bg-culinGreen rounded-full transition-all"
                        style={{ width: `${[72, 45, 88, 30, 60][i]}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="border-l-2 border-culinGreen pl-4">
                <p className="text-culinText italic leading-relaxed">
                  &ldquo;{content.balance.example}&rdquo;
                </p>
              </div>
            </div>

            <div className="absolute -top-3 -right-3 w-0 h-0 border-t-[16px] border-t-culinGreen border-l-[16px] border-l-transparent" />
          </div>
        </div>
      </div>
    </section>
  );
}
