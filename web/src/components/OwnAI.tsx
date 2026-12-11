// Bring your own AI (ADR 0014; founder decisions #55 and #59): the original Request Intelligence
// workflow, run in the person's own ChatGPT or Claude with their own Basecamp connector. idk only
// hands over the prompt, as the service wrote it for the templates this person may use. Favor's
// model is not involved, nothing is sent from here, and the person's own app files the request,
// as them, after they say yes in that app.
//
// Request templates remain `request`-only. Ask-only people can copy their own question locally.
import { useEffect, useId, useRef, useState } from 'react';
import * as api from '../api/client';
import type { OwnAgent } from '../api/types';
import { useStore } from '../store/store';
import { Icon } from './ui';

/** A secondary way to the same request. `className` is the look of the place it sits in. */
export function OwnAIButton({ className = 'textbtn', label = 'use your own AI', question = '' }: { className?: string; label?: string; question?: string }) {
  const capabilities = useStore((s) => s.capabilities);
  const [open, setOpen] = useState(false);
  if (!capabilities.includes('ask') && !capabilities.includes('request')) return null;
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} aria-haspopup="dialog">
        {label}
      </button>
      {open && (capabilities.includes('request')
        ? <OwnAISheet onClose={() => setOpen(false)} />
        : <OwnQuestionSheet question={question} onClose={() => setOpen(false)} />)}
    </>
  );
}

/** Ask-only: the prompt contains only text supplied by this person, never request templates. */
function OwnQuestionSheet({ question, onClose }: { question: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [text, setText] = useState(question);
  const [said, setSaid] = useState<'copied' | 'manual' | null>(null);
  useEffect(() => { if (ref.current && !ref.current.open) ref.current.showModal(); }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setSaid('copied');
    } catch {
      setSaid('manual');
    }
  }
  return (
    <dialog ref={ref} className="ask gapsheet ownai" aria-labelledby={id} onClose={onClose}>
      <div className="ask__in">
        <h2 id={id} className="title title--s">use your own AI.</h2>
        <div className="ask__body">
          <p>Copy your question into your own ChatGPT or Claude. Your AI provider will see what you paste.</p>
          <label htmlFor={`${id}-question`}>Your question or conversation</label>
          <textarea id={`${id}-question`} value={text} onChange={(event) => { setText(event.target.value); setSaid(null); }} />
          <p role="status">{said === 'copied' ? 'Copied. Paste it into your own AI.' : said === 'manual' ? 'Your browser could not copy it. Select and copy your text above.' : ''}</p>
        </div>
        <div className="ask__acts">
          <button type="button" className="btn btn--line" onClick={() => ref.current?.close()}>close</button>
          <button type="button" className="btn btn--ink" disabled={!text.trim()} onClick={() => void copy()}>copy prompt</button>
        </div>
      </div>
    </dialog>
  );
}

function OwnAISheet({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [got, setGot] = useState<{ agent: OwnAgent | null; failed: boolean }>({ agent: null, failed: false });
  const [said, setSaid] = useState<'copied' | 'manual' | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    let gone = false;
    api
      .ownAgent()
      .then((agent) => !gone && setGot({ agent, failed: false }))
      .catch(() => !gone && setGot({ agent: null, failed: true }));
    return () => {
      gone = true;
    };
  }, []);

  const agent = got.agent;
  async function copy() {
    if (!agent) return;
    try {
      await navigator.clipboard.writeText(agent.prompt);
      setSaid('copied');
    } catch {
      setSaid('manual');
    }
  }

  return (
    <dialog
      ref={ref}
      className="ask gapsheet ownai"
      aria-labelledby={id}
      aria-describedby={`${id}-what`}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) ref.current?.close();
      }}
    >
      <div className="ask__in">
        <h2 id={id} className="title title--s">
          use your own AI.
        </h2>
        <div className="ask__body">
          <p id={`${id}-what`}>
            Copy this prompt into ChatGPT or Claude, in your own account. It walks you through the same request, one
            question at a time, and files it in Basecamp with your own connector once you say yes.
          </p>
          {agent ? (
            <>
              <p className="quiet">{agent.notice}</p>
              <details className="why">
                <summary>
                  <Icon name="chev" size={14} />
                  See the prompt
                </summary>
                <figure className="ab-code">
                  <pre tabIndex={0} aria-label="The prompt">
                    {agent.prompt}
                  </pre>
                </figure>
              </details>
              <p className="quiet">
                <small>Prompt version {agent.version}</small>
              </p>
            </>
          ) : got.failed ? (
            <p className="quiet" role="alert">
              idk could not load the prompt. Nothing was sent anywhere. Try again in a moment.
            </p>
          ) : (
            <p className="quiet" aria-busy="true">
              Getting the prompt…
            </p>
          )}
          <p className="quiet" role="status">
            {said === 'copied'
              ? 'Copied. Paste it into your own AI to start.'
              : said === 'manual'
                ? 'Your browser did not let idk copy it. Open “See the prompt” and copy it from there.'
                : ''}
          </p>
        </div>
        <div className="ask__acts">
          <button type="button" className="btn btn--line" autoFocus onClick={() => ref.current?.close()}>
            close
          </button>
          <button type="button" className="btn btn--ink" disabled={!agent} onClick={() => void copy()}>
            <Icon name={said === 'copied' ? 'check' : 'copy'} size={16} /> {said === 'copied' ? 'copied' : 'copy prompt'}
          </button>
        </div>
      </div>
    </dialog>
  );
}
