declare module "subset-font" {
  /** 指定した文字だけを残したフォントを作る（harfbuzz の hb-subset） */
  export default function subsetFont(
    font: Buffer | Uint8Array,
    text: string,
    options?: { targetFormat?: "sfnt" | "truetype" | "woff" | "woff2" },
  ): Promise<Buffer>;
}
