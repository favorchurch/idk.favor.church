import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { extractStructuredMentions } from '../src/adapters/basecamp/mentions.js';

const MENTION = 'application/vnd.basecamp.mention';

function mention(personId: string, label = 'Synthetic'): string {
  return (
    `<bc-attachment sgid="SYNTHETIC-SGID" content-type="${MENTION}" ` +
    `content='&lt;bc-mention class="mentionable-person" gid="gid://bc3/Person/${personId}"&gt;` +
    `&lt;span&gt;${label}&lt;/span&gt;&lt;/bc-mention&gt;'>` +
    `<figure><img data-avatar-for-person-id="${personId}" alt="${label}"><figcaption>${label}</figcaption></figure>` +
    `</bc-attachment>`
  );
}

describe('extractStructuredMentions', () => {
  it('finds a real structured mention', () => {
    expect(extractStructuredMentions(`<p>Thanks ${mention('9900000301')}</p>`)).toEqual([
      { personId: '9900000301' },
    ]);
  });

  it('reads the synthetic example: one real mention among several look-alikes', () => {
    const html = readFileSync(new URL('../examples/rich-text.mentions.synthetic.html', import.meta.url), 'utf8');
    expect(extractStructuredMentions(html)).toEqual([{ personId: '9900000301' }]);
  });

  it('never treats typed names or placeholders as mentions', () => {
    const html = '<p>Tag @Yourself, @DeptHead and Synthetic Requester. cc @9900000301</p>';
    expect(extractStructuredMentions(html)).toEqual([]);
  });

  it('ignores markup a person typed as text', () => {
    const typed = `&lt;bc-attachment content-type="${MENTION}" content="gid://bc3/Person/9900000999"&gt;`;
    expect(extractStructuredMentions(`<p>${typed}</p>`)).toEqual([]);
  });

  it('ignores attachments that are not mentions', () => {
    const upload = '<bc-attachment sgid="X" content-type="image/png" content="gid://bc3/Person/9900000301"></bc-attachment>';
    expect(extractStructuredMentions(upload)).toEqual([]);
  });

  it('ignores a mention that names no person, or more than one', () => {
    const none = `<bc-attachment content-type="${MENTION}" content="&lt;bc-mention&gt;"></bc-attachment>`;
    const two = `<bc-attachment content-type="${MENTION}" content="gid://bc3/Person/1 gid://bc3/Person/2"></bc-attachment>`;
    expect(extractStructuredMentions(none + two)).toEqual([]);
  });

  it('does not take a person from the avatar markup alone', () => {
    const html = `<bc-attachment content-type="${MENTION}"><img data-avatar-for-person-id="9900000301"></bc-attachment>`;
    expect(extractStructuredMentions(html)).toEqual([]);
  });

  it('keeps first-appearance order and drops repeats', () => {
    const html = `${mention('20')} then ${mention('10')} and again ${mention('20')}`;
    expect(extractStructuredMentions(html)).toEqual([{ personId: '20' }, { personId: '10' }]);
  });

  it('tolerates attribute order, quoting style and a > inside a quoted value', () => {
    const reordered = `<bc-attachment content="a > b gid://bc3/Person/77" sgid='X' content-type='${MENTION}'></bc-attachment>`;
    expect(extractStructuredMentions(reordered)).toEqual([{ personId: '77' }]);
  });

  it('does not confuse a longer element name with bc-attachment', () => {
    const other = `<bc-attachment-gallery content-type="${MENTION}" content="gid://bc3/Person/5"></bc-attachment-gallery>`;
    expect(extractStructuredMentions(other)).toEqual([]);
  });

  it('survives truncated or malformed markup without inventing a mention', () => {
    expect(extractStructuredMentions(`<bc-attachment content-type="${MENTION}" content="gid://bc3/Person/5`)).toEqual([]);
    expect(extractStructuredMentions('<bc-attachment')).toEqual([]);
    expect(extractStructuredMentions('')).toEqual([]);
  });
});
