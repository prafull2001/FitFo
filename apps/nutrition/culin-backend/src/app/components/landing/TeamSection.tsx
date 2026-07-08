'use client';

import React from 'react';
import { content } from '@/lib/content';

export default function TeamSection() {
  return (
    <section id="team" className="relative py-24 border-b border-borderSoft">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-8">
        <div className="mb-16 max-w-2xl">
          <span className="text-xs font-mono uppercase tracking-[0.16em] text-culinGreen mb-4 block">
            {content.team.label}
          </span>
          <h2 className="text-4xl md:text-5xl lg:text-6xl text-culinText leading-tight mb-4">
            {content.team.title}
          </h2>
          <p className="text-lg text-culinMuted leading-relaxed">
            {content.team.subtitle}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-12">
          {content.team.members.map((member) => (
            <div
              key={member.name}
              className="relative bg-culinCard/50 backdrop-blur-sm border border-borderSoft rounded-2xl p-8"
            >
              <div className="w-14 h-14 rounded-full bg-culinGreen/20 flex items-center justify-center mb-5">
                <span className="text-xl font-semibold text-culinGreen">
                  {member.name.split(' ').map((n) => n[0]).join('')}
                </span>
              </div>
              <h3 className="text-xl text-culinText mb-1">{member.name}</h3>
              <p className="text-sm text-culinGreen font-mono uppercase tracking-wider mb-4">
                {member.title}
              </p>
              <p className="text-culinMuted leading-relaxed text-sm">{member.bio}</p>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-4">
          {content.team.credibility.map((item) => (
            <span
              key={item}
              className="px-5 py-2.5 rounded-full border border-borderSoft text-sm text-culinMuted"
            >
              {item}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
