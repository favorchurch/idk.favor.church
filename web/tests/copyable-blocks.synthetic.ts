import type { Block } from '../src/data/types';

export const email = 'Subject: Sample workshop\n\nHello, friend. Here’s a synthetic invitation.\n\n  See you there.\n';
export const plain = 'First line\n\nSecond line with <script>plain text</script> and {{ sample }}.\n';
export const shell = '\n# Print a synthetic example\n  printf "%s\\n" "sample"\n\tprintf "%s\\n" "<script>literal</script>"\n';

export const copyableBlocks: Block[] = [
  { t: 'code', lang: 'email', label: 'Email template', text: email },
  { t: 'code', lang: 'Text', label: 'Plain text to copy', text: plain },
  { t: 'code', lang: 'bash', label: 'Shell example', text: shell },
];
