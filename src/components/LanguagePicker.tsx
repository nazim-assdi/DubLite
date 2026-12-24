import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Globe, Search, Check } from 'lucide-react';
import { POPULAR_LANGUAGES } from '../utils/languages';

interface LanguagePickerProps {
  value: string;
  onChange: (lang: string) => void;
  id?: string;
  label?: string;
  compact?: boolean;
  align?: 'left' | 'right';
}

export function LanguagePicker({
  value,
  onChange,
  id = 'target-language',
  label,
  compact = false,
  align = 'left',
}: LanguagePickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    if (open) {
      document.addEventListener('mousedown', onDocClick);
      document.addEventListener('keydown', onKeyDown);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return POPULAR_LANGUAGES;
    return POPULAR_LANGUAGES.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.nativeName.toLowerCase().includes(q) ||
        l.bcp47.toLowerCase().includes(q),
    );
  }, [query]);

  const trimmedQuery = query.trim();
  const hasExactMatch = POPULAR_LANGUAGES.some(
    (l) => l.name.toLowerCase() === trimmedQuery.toLowerCase(),
  );

  const selectLanguage = (lang: string) => {
    onChange(lang);
    setQuery('');
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative">
      {label && (
        <label htmlFor={id} className="block text-xs font-medium text-[#5A6270] mb-1.5">
          {label}
        </label>
      )}
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full flex items-center justify-between gap-2 bg-white border border-[#E2E5EB] rounded-lg text-left text-[#111318] hover:border-[#C7CDD8] focus-visible:outline-2 focus-visible:outline-offset-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-3 py-1.5 text-sm h-9' : 'px-3.5 py-2.5 text-sm min-h-[42px]'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <Globe className="w-4 h-4 text-[#5A6270] shrink-0" aria-hidden="true" />
          <span className="font-medium truncate">{value || 'Select language'}</span>
        </span>
        <ChevronDown
          className={`w-4 h-4 text-[#5A6270] shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose target language"
          className={`absolute z-50 mt-1.5 w-72 max-w-[calc(100vw-2rem)] bg-white border border-[#E2E5EB] rounded-xl shadow-[0_12px_32px_rgba(17,19,24,0.12)] overflow-hidden ${
            align === 'right' ? 'left-0 sm:left-auto sm:right-0' : 'left-0'
          }`}
        >
          <div className="p-2.5 border-b border-[#E2E5EB]">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-[#5A6270] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && trimmedQuery) {
                    e.preventDefault();
                    selectLanguage(filtered[0]?.name ?? trimmedQuery);
                  }
                }}
                placeholder="Search or type any language..."
                aria-label="Search or enter any language"
                className="w-full pl-8 pr-3 py-1.5 text-sm bg-[#F7F8FA] border border-[#E2E5EB] rounded-lg text-[#111318] placeholder:text-[#7D8594] focus:bg-white focus:border-[#111318] focus:outline-none"
              />
            </div>
          </div>

          <ul role="listbox" className="max-h-64 overflow-y-auto py-1">
            {trimmedQuery && !hasExactMatch && (
              <li>
                <button
                  type="button"
                  onClick={() => selectLanguage(trimmedQuery)}
                  className="w-full px-3 py-2 text-left text-sm text-[#D9381E] font-medium hover:bg-[#F7F8FA] flex items-center justify-between cursor-pointer"
                >
                  <span className="truncate">Use custom: “{trimmedQuery}”</span>
                </button>
              </li>
            )}
            {filtered.map((lang) => {
              const selected = lang.name.toLowerCase() === value.toLowerCase();
              return (
                <li key={lang.bcp47}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => selectLanguage(lang.name)}
                    className={`w-full px-3 py-2 text-left text-sm flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      selected ? 'bg-[#F7F8FA] font-medium text-[#111318]' : 'text-[#111318] hover:bg-[#F7F8FA]'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="truncate">{lang.name}</span>
                      {lang.nativeName !== lang.name && (
                        <span className="text-xs text-[#5A6270] truncate">{lang.nativeName}</span>
                      )}
                    </span>
                    {selected && <Check className="w-4 h-4 text-[#D9381E] shrink-0" aria-hidden="true" />}
                  </button>
                </li>
              );
            })}
            {filtered.length === 0 && !trimmedQuery && (
              <li className="px-3 py-4 text-sm text-[#5A6270] text-center">No languages found</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
