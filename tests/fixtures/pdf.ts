export function samplePdf(body='BT /F1 14 Tf 72 725 Td (Listar productos) Tj T* (Ver stock) Tj ET'){
 const parts=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
  '<< /Length '+Buffer.byteLength(body)+' >>\nstream\n'+body+'\nendstream',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
 let doc='%PDF-1.4\n';
 const offsets:number[]=[];
 for(const [i,part] of parts.entries()){offsets.push(Buffer.byteLength(doc));doc+=(i+1)+' 0 obj\n'+part+'\nendobj\n';}
 const xref=Buffer.byteLength(doc);
 doc+='xref\n0 '+(offsets.length+1)+'\n0000000000 65535 f \n';
 for(const offset of offsets)doc+=String(offset).padStart(10,'0')+' 00000 n \n';
 doc+='trailer\n<< /Size '+(offsets.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
 return Buffer.from(doc);
}
