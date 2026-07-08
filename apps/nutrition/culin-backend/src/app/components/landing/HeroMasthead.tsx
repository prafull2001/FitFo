'use client';

import React from 'react';
import { content } from '@/lib/content';

export default function HeroMasthead() {
  const scrollToDemo = () => {
    document.getElementById('demo')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <section className="relative min-h-screen flex items-center justify-center overflow-hidden pt-[70px]">
      <div className="relative z-20 max-w-[1200px] mx-auto px-6 lg:px-8 py-20">
        <div className="mb-8 flex justify-center">
          <span className="inline-flex items-center gap-2 px-4 py-2 border border-borderSoft rounded-full text-culinMuted text-xs font-mono uppercase tracking-[0.16em]">
            {content.hero.eyebrow}
          </span>
        </div>

        <h1 className="text-[42px] sm:text-[56px] md:text-[76px] leading-[0.95] text-culinText mb-8 tracking-tight text-center max-w-[900px] mx-auto">
          {content.hero.headline}
        </h1>

        <p className="text-lg md:text-xl text-culinMuted leading-relaxed text-center max-w-[680px] mx-auto mb-12">
          {content.hero.subheadline}
        </p>

        <div className="flex flex-col sm:flex-row gap-4 justify-center items-center mb-16">
          <button
            onClick={scrollToDemo}
            className="px-8 py-4 bg-white text-culinBg hover:bg-culinGreen hover:text-white rounded-full font-medium transition-all duration-200 text-base min-w-[200px]"
          >
            {content.hero.ctaPrimary}
          </button>
          <a
            href={content.hero.secondaryHref}
            className="px-8 py-4 border border-borderSoft text-culinText hover:border-culinGreen hover:text-culinGreen rounded-full font-medium transition-all duration-200 text-base min-w-[200px] text-center"
          >
            {content.hero.ctaSecondary}
          </a>
        </div>

        <p className="text-sm text-culinMuted/60 text-center max-w-lg mx-auto italic">
          {content.brand.positioning}
        </p>
      </div>

      <div className="absolute bottom-8 left-1/2 -translate-x-1/2 z-20">
        <div className="w-6 h-10 border-2 border-borderSoft rounded-full flex items-start justify-center p-2">
          <div className="w-1 h-3 bg-culinGreen rounded-full animate-bounce" />
        </div>
      </div>
    </section>
  );
}
