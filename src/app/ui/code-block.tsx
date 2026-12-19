import { Copy } from "lucide-react";
import { Button } from "./button";
import { useToast } from "./feedback";

/** Copies `text` and says so. `label` names what is copied for screen readers ("Copy token"). */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast("Copied");
    } catch {
      toast("Copy failed. Select the text and copy it.", "danger");
    }
  };
  return (
    <Button variant="outline" size="sm" icon={<Copy />} aria-label={label} onClick={copy}>
      Copy
    </Button>
  );
}

/** Code, configuration or a command to copy. Long lines wrap, so nothing hides behind a sideways scroll on a phone. */
export function CodeBlock({ title, code }: { title: string; code: string }) {
  return (
    <figure data-slot="code-block" className="rounded-lg border bg-muted">
      <figcaption className="flex items-center justify-between gap-3 border-b py-1.5 pr-1.5 pl-4">
        <span className="text-xs font-medium text-muted-foreground">{title}</span>
        <CopyButton text={code} label={`Copy ${title}`} />
      </figcaption>
      <pre className="px-4 py-3 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap text-foreground">{code}</pre>
    </figure>
  );
}
