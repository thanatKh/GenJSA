const OUTSIDE_AIS = [
  { name: "ChatGPT", href: "https://chatgpt.com/" },
  { name: "Claude", href: "https://claude.ai/new" },
  { name: "Gemini", href: "https://gemini.google.com/app" },
] as const;

export function OutsideAiLinks() {
  return OUTSIDE_AIS.map(({ name, href }) => (
    <a key={name} href={href} target="_blank" rel="noopener noreferrer" className="press inline-flex min-h-11 items-center rounded-full border border-line px-2.5 text-sm font-medium text-navy hover:bg-navy-soft lg:pointer-fine:min-h-9">
      {name}
    </a>
  ));
}
