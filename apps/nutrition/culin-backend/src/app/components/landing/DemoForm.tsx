'use client';

import React, { useState } from 'react';
import { content } from '@/lib/content';

type FormData = {
  name: string;
  email: string;
  company: string;
  role: string;
  message: string;
};

const initialForm: FormData = {
  name: '',
  email: '',
  company: '',
  role: '',
  message: '',
};

export default function DemoForm() {
  const [form, setForm] = useState<FormData>(initialForm);
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatus('loading');

    try {
      const res = await fetch('/api/demo-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });

      if (!res.ok) throw new Error('Request failed');
      setStatus('success');
      setForm(initialForm);
    } catch {
      setStatus('error');
    }
  };

  return (
    <section id="demo" className="relative py-24 border-b border-borderSoft">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-16 items-start">
          <div>
            <span className="text-xs font-mono uppercase tracking-[0.16em] text-culinGreen mb-4 block">
              {content.demo.label}
            </span>
            <h2 className="text-4xl md:text-5xl text-culinText leading-tight mb-4">
              {content.demo.title}
            </h2>
            <p className="text-lg text-culinMuted leading-relaxed mb-8">
              {content.demo.subtitle}
            </p>
            <p className="text-sm text-culinMuted/60">
              Or email us directly at{' '}
              <a
                href={`mailto:${content.brand.email}`}
                className="text-culinGreen hover:underline"
              >
                {content.brand.email}
              </a>
            </p>
          </div>

          <div className="bg-culinCard/50 backdrop-blur-sm border border-borderSoft rounded-2xl p-8">
            {status === 'success' ? (
              <div className="text-center py-12">
                <div className="w-12 h-12 rounded-full bg-culinGreen/20 flex items-center justify-center mx-auto mb-4">
                  <svg className="w-6 h-6 text-culinGreen" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                </div>
                <p className="text-xl text-culinText">{content.demo.success}</p>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label htmlFor="name" className="block text-xs font-mono uppercase tracking-wider text-culinMuted mb-2">
                      {content.demo.fields.name}
                    </label>
                    <input
                      id="name"
                      name="name"
                      type="text"
                      required
                      value={form.name}
                      onChange={handleChange}
                      className="w-full px-4 py-3 bg-culinBg/50 border border-borderSoft rounded-xl text-culinText placeholder:text-culinMuted/40 focus:outline-none focus:border-culinGreen transition-colors"
                    />
                  </div>
                  <div>
                    <label htmlFor="email" className="block text-xs font-mono uppercase tracking-wider text-culinMuted mb-2">
                      {content.demo.fields.email}
                    </label>
                    <input
                      id="email"
                      name="email"
                      type="email"
                      required
                      value={form.email}
                      onChange={handleChange}
                      className="w-full px-4 py-3 bg-culinBg/50 border border-borderSoft rounded-xl text-culinText placeholder:text-culinMuted/40 focus:outline-none focus:border-culinGreen transition-colors"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label htmlFor="company" className="block text-xs font-mono uppercase tracking-wider text-culinMuted mb-2">
                      {content.demo.fields.company}
                    </label>
                    <input
                      id="company"
                      name="company"
                      type="text"
                      value={form.company}
                      onChange={handleChange}
                      className="w-full px-4 py-3 bg-culinBg/50 border border-borderSoft rounded-xl text-culinText placeholder:text-culinMuted/40 focus:outline-none focus:border-culinGreen transition-colors"
                    />
                  </div>
                  <div>
                    <label htmlFor="role" className="block text-xs font-mono uppercase tracking-wider text-culinMuted mb-2">
                      {content.demo.fields.role}
                    </label>
                    <input
                      id="role"
                      name="role"
                      type="text"
                      value={form.role}
                      onChange={handleChange}
                      className="w-full px-4 py-3 bg-culinBg/50 border border-borderSoft rounded-xl text-culinText placeholder:text-culinMuted/40 focus:outline-none focus:border-culinGreen transition-colors"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="message" className="block text-xs font-mono uppercase tracking-wider text-culinMuted mb-2">
                    {content.demo.fields.message}
                  </label>
                  <textarea
                    id="message"
                    name="message"
                    rows={4}
                    value={form.message}
                    onChange={handleChange}
                    className="w-full px-4 py-3 bg-culinBg/50 border border-borderSoft rounded-xl text-culinText placeholder:text-culinMuted/40 focus:outline-none focus:border-culinGreen transition-colors resize-none"
                  />
                </div>

                {status === 'error' && (
                  <p className="text-sm text-red-400">Something went wrong. Please try again or email us directly.</p>
                )}

                <button
                  type="submit"
                  disabled={status === 'loading'}
                  className="w-full py-4 bg-white text-culinBg hover:bg-culinGreen hover:text-white rounded-xl font-medium transition-all duration-200 disabled:opacity-50"
                >
                  {status === 'loading' ? 'Sending…' : content.demo.cta}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
