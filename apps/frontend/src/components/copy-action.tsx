import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';

export function CopyAction({ label, value }: { label: string; value: string }) {
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(''), 2200);
    return () => clearTimeout(timer);
  }, [feedback]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback('Copied');
    } catch {
      setFeedback('Select and copy manually');
    }
  }
  return <button type="button" onClick={copy} className="inline-flex items-center gap-1.5 text-xs font-semibold hover:underline">
    {feedback === 'Copied' ? <Check size={13} /> : <Copy size={13} />}
    <span aria-live="polite">{feedback || label}</span>
  </button>;
}
