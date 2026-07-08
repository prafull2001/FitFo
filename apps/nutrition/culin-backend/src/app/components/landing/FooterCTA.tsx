'use client';

import React from 'react';
import { content } from '@/lib/content';

export default function FooterCTA() {
  const scrollToDemo = () => {
    document.getElementById('demo')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <section className="relative bg-culinCard/30 backdrop-blur-sm py-24">
      <div className="max-w-[1100px] mx-auto px-6 lg:px-8 text-center">
        <p className="text-xs font-mono uppercase tracking-[0.16em] text-culinGreen mb-6">
          {content.brand.name}
        </p>
        <h2 className="text-3xl sm:text-4xl md:text-5xl leading-tight text-culinText mb-4 max-w-2xl mx-auto">
          {content.footer.title}
        </h2>
        <p className="text-lg text-culinMuted mb-12 max-w-xl mx-auto">
          {content.footer.subtitle}
        </p>

        <div className="flex flex-col sm:flex-row gap-4 justify-center">
          <button
            onClick={scrollToDemo}
            className="px-10 py-4 bg-white text-culinBg hover:bg-culinGreen hover:text-white rounded-full font-medium transition-all duration-200 text-lg"
          >
            {content.footer.ctaPrimary}
          </button>
          <a
            href={`mailto:${content.brand.email}`}
            className="px-10 py-4 border-2 border-borderSoft text-culinText hover:border-culinGreen hover:text-culinGreen rounded-full font-medium transition-all duration-200 text-lg"
          >
            {content.footer.ctaSecondary}
          </a>
        </div>
      </div>

      <footer className="max-w-[1400px] mx-auto px-6 lg:px-8 mt-24 pt-12 border-t border-borderSoft">
        <div className="flex flex-col md:flex-row justify-between items-center gap-6">
          <div className="text-culinMuted text-sm">{content.footer.copyright}</div>
          <div className="flex items-center gap-8">
            <a
              href={`mailto:${content.brand.email}`}
              className="text-culinMuted hover:text-culinGreen transition-colors text-sm"
            >
              Contact
            </a>
            <a href="#" className="text-culinMuted hover:text-culinGreen transition-colors text-sm">
              Privacy
            </a>
            <a href="#" className="text-culinMuted hover:text-culinGreen transition-colors text-sm">
              Terms
            </a>
          </div>
        </div>
      </footer>
    </section>
  );
}
