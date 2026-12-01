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
    const none = `<bc-attachment sgid="S" content-type="${MENTION}" content="&lt;bc-mention&gt;"></bc-attachment>`;
    const two = `<bc-attachment sgid="S" content-type="${MENTION}" content="gid://bc3/Person/1 gid://bc3/Person/2"></bc-attachment>`;
    expect(extractStructuredMentions(none + two)).toEqual([]);
  });

  it('does not take a person from the avatar markup alone', () => {
    const html = `<bc-attachment sgid="S" content-type="${MENTION}"><img data-avatar-for-person-id="9900000301"></bc-attachment>`;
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
    const other = `<bc-attachment-gallery sgid="S" content-type="${MENTION}" content="gid://bc3/Person/5"></bc-attachment-gallery>`;
    expect(extractStructuredMentions(other)).toEqual([]);
  });

  it('finds a mention after text whose lowercase form is longer than the original', () => {
    // "İ" lowercases to two characters. Indexing a lowercased copy would shift every later offset.
    const html = `<p>İstanbul İİİ trip ${mention('42')}</p><TEXTAREA>İ</TEXTAREA>${mention('43')}`;
    expect(extractStructuredMentions(html)).toEqual([{ personId: '42' }, { personId: '43' }]);
  });

  it('does not trust a mention whose identifying attributes are repeated', () => {
    // HTML keeps the first of a repeated attribute. A reader that kept the last would name someone else.
    const twoContents =
      `<bc-attachment sgid="S" content-type="${MENTION}" content="gid://bc3/Person/111" ` +
      `content="gid://bc3/Person/222"></bc-attachment>`;
    const twoTypes =
      `<bc-attachment sgid="S" content-type="image/png" content-type="${MENTION}" ` +
      `content="gid://bc3/Person/333"></bc-attachment>`;
    expect(extractStructuredMentions(twoContents + twoTypes)).toEqual([]);
  });

  it('requires the signed ID that every real mention carries', () => {
    const unsigned = `<bc-attachment content-type="${MENTION}" content="gid://bc3/Person/5"></bc-attachment>`;
    const blank = `<bc-attachment sgid=" " content-type="${MENTION}" content="gid://bc3/Person/5"></bc-attachment>`;
    expect(extractStructuredMentions(unsigned + blank)).toEqual([]);
  });

  it('ignores mention markup hidden inside another element’s attribute', () => {
    const smuggled =
      `<a href="https://example.test" title="<bc-attachment sgid='S' content-type='${MENTION}' ` +
      `content='gid://bc3/Person/5'>">a link</a>`;
    expect(extractStructuredMentions(smuggled)).toEqual([]);
  });

  it('ignores mention markup inside a comment or a text-only element', () => {
    const fake = `<bc-attachment sgid="S" content-type="${MENTION}" content="gid://bc3/Person/5"></bc-attachment>`;
    expect(extractStructuredMentions(`<!-- ${fake} -->`)).toEqual([]);
    expect(extractStructuredMentions(`<textarea>${fake}</textarea>`)).toEqual([]);
    expect(extractStructuredMentions(`<SCRIPT>${fake}</SCRIPT>`)).toEqual([]);
  });

  it('still finds a real mention after other markup, a comment and a stray <', () => {
    const html = `<p>3 < 5 <a title="a > b">x</a><!-- note --><textarea>t</textarea>${mention('7')}</p>`;
    expect(extractStructuredMentions(html)).toEqual([{ personId: '7' }]);
  });

  it('survives truncated or malformed markup without inventing a mention', () => {
    expect(extractStructuredMentions(`<bc-attachment sgid="S" content-type="${MENTION}" content="gid://bc3/Person/5`)).toEqual([]);
    expect(extractStructuredMentions(`<!-- never closed ${mention('5')}`)).toEqual([]);
    expect(extractStructuredMentions(`<textarea>never closed ${mention('5')}`)).toEqual([]);
    expect(extractStructuredMentions('<bc-attachment')).toEqual([]);
    expect(extractStructuredMentions('')).toEqual([]);
  });
});
