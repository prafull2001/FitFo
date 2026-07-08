'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { cn } from '@/lib/cn';
import { content } from '@/lib/content';

export default function LandingHeader() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const router = useRouter();

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 20);
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const scrollToDemo = () => {
    setMobileOpen(false);
    document.getElementById('demo')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <header
      className={cn(
        'fixed top-0 left-0 right-0 z-50 transition-all duration-300',
        scrolled
          ? 'bg-culinBg/95 backdrop-blur-xl border-b border-borderSoft'
          : 'bg-transparent'
      )}
    >
      <div className="max-w-[1400px] mx-auto px-6 lg:px-8">
        <div className="flex items-center justify-between h-[70px]">
          <Link href="/" className="flex items-center gap-2 group">
            <span className="w-8 h-8 rounded-lg bg-culinGreen flex items-center justify-center text-culinBg font-bold text-sm">
              C
            </span>
            <span className="text-culinText font-semibold text-lg tracking-tight group-hover:text-culinGreen transition-colors">
              {content.brand.name}
            </span>
          </Link>

          <nav className="hidden lg:flex items-center gap-8">
            {content.nav.links.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="text-sm text-culinMuted hover:text-culinGreen transition-colors"
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-3">
            <button
              onClick={() => router.push('/chat')}
              className="hidden sm:block text-sm text-culinMuted hover:text-culinText transition-colors px-3 py-2"
            >
              Login
            </button>
            <button
              onClick={scrollToDemo}
              className="bg-white text-culinBg hover:bg-culinGreen hover:text-white px-5 py-2 rounded-full transition-all duration-200 text-sm font-medium"
            >
              {content.nav.cta}
            </button>
            <button
              onClick={() => setMobileOpen(!mobileOpen)}
              className="lg:hidden p-2 text-culinMuted hover:text-culinText"
              aria-label="Toggle menu"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                {mobileOpen ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                )}
              </svg>
            </button>
          </div>
        </div>

        {mobileOpen && (
          <nav className="lg:hidden pb-6 border-t border-borderSoft pt-4 space-y-3">
            {content.nav.links.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="block text-culinMuted hover:text-culinGreen transition-colors py-2"
              >
                {link.label}
              </a>
            ))}
            <button
              onClick={() => router.push('/chat')}
              className="block text-culinMuted hover:text-culinText transition-colors py-2"
            >
              Login
            </button>
          </nav>
        )}
      </div>
    </header>
  );
}
