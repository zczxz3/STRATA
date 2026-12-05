export type Caption = { at:number|null; text:string; translation:string };
export type CaptionDocument = { kind:'synced'|'plain'|'instrumental'|'missing'; source:string; text:string; translation?:string; localEncoding?:string; selected?:boolean };
export function captionLines(doc:CaptionDocument):Caption[];
export function firstCaptionAfter(lines:Caption[], time:number):number;
