// gzip / zlib inflate via the platform DecompressionStream (browsers, Node ≥ 18).
export async function gunzip(bytes, format = 'gzip') {
  if (typeof DecompressionStream === 'undefined') throw new Error('DecompressionStream not available: cannot read compressed data');
  const ds = new DecompressionStream(format);
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export const isGzip = (u8) => u8.length > 2 && u8[0] === 0x1f && u8[1] === 0x8b;
