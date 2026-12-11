declare module 'html2pdf.js' {
  export interface Html2PdfOptions {
    margin?: number | [number, number] | [number, number, number, number];
    filename?: string;
    image?: { type?: 'jpeg' | 'png' | 'webp'; quality?: number };
    html2canvas?: { scale?: number; useCORS?: boolean; logging?: boolean };
    jsPDF?: {
      unit?: string;
      format?: string | [number, number];
      orientation?: 'portrait' | 'landscape';
    };
  }

  export interface Html2PdfWorker {
    set(opt: Html2PdfOptions): Html2PdfWorker;
    from(src: HTMLElement | string): Html2PdfWorker;
    save(): Promise<void>;
  }

  const html2pdf: (
    source?: HTMLElement | string,
    opt?: Html2PdfOptions
  ) => Html2PdfWorker;

  export default html2pdf;
}