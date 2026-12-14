import {TextReader,Uint8ArrayWriter,ZipWriter} from '@zip.js/zip.js/index-native.js';
const ns='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const mainType='application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
export const sampleBody='<w:p><w:r><w:t>Catálogo &amp; ventas</w:t></w:r></w:p>'
 +'<w:p><w:hyperlink r:id="rId1"><w:r><w:t>Consultar precios</w:t></w:r></w:hyperlink>'
 +'<w:del><w:r><w:delText>No mostrar</w:delText></w:r></w:del></w:p>'
 +'<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Ver stock</w:t></w:r></w:p></w:tc></w:tr></w:tbl>';
export function docXml(body=sampleBody){
 return '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="'+ns+'" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>'+body+'</w:body></w:document>';
}
export async function docxZip(document=docXml(),{macro=false,omitDocument=false}: {macro?:boolean;omitDocument?:boolean}={}){
 const zip=new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false});
 const types='<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="'+mainType+'"/></Types>';
 await zip.add('[Content_Types].xml',new TextReader(types));
 if(!omitDocument)await zip.add('word/document.xml',new TextReader(document));
 await zip.add('word/_rels/document.xml.rels',new TextReader('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="https://example.test/never-open" TargetMode="External"/></Relationships>'));
 if(macro)await zip.add('word/vbaProject.bin',new TextReader('fixture'));
 return zip.close();
}
