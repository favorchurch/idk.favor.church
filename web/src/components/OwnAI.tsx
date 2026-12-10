// Bring your own AI (ADR 0014; founder decisions #55 and #59): the original Request Intelligence
// workflow, run in the person's own ChatGPT or Claude with their own Basecamp connector. idk only
// hands over the prompt, as the service wrote it for the templates this person may use. Favor's
// model is not involved, nothing is sent from here, and the person's own app files the request,
// as them, after they say yes in that app.
//
// Shown only to someone who may file requests (`request`); the service refuses anyone else.
import { useEffect, useId, useRef, useState } from 'react';
import * as api from '../api/client';
import type { OwnAgent } from '../api/types';
import { useViewer } from '../store/store';
import { Icon } from './ui';

/** A secondary way to the same request. `className` is the look of the place it sits in. */
export function OwnAIButton({ className = 'textbtn', label = 'use your own AI' }: { className?: string; label?: string }) {
  const viewer = useViewer();
  const [open, setOpen] = useState(false);
  if (!viewer.idkRock) return null;
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} aria-haspopup="dialog">
        {label}
      </button>
      {open && <OwnAISheet onClose={() => setOpen(false)} />}
    </>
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
                <div className="why__body">
                  <figure className="ab-code">
                    <pre tabIndex={0} aria-label="The prompt">
                      <code>{agent.prompt}</code>
                    </pre>
                  </figure>
                </div>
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
