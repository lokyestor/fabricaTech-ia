export const catalogReceiptLimit=2048;
export const catalogRecipeId='web.local-catalog-search-v1';
export type CatalogReceipt={schema:1;recipe:typeof catalogRecipeId;revision:number;requirementId:string;sha256:string};

export function createCatalogReceipt(revision:number,requirementId:string,sha256:string):CatalogReceipt{
 return {schema:1,recipe:catalogRecipeId,revision,requirementId,sha256};
}
export function readCatalogReceipt(bytes:Uint8Array):CatalogReceipt|null{
 if(bytes.length<1||bytes.length>catalogReceiptLimit)return null;
 try{
  const data:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if(!data||typeof data!=='object'||Array.isArray(data))return null;
  const row=data as Record<string,unknown>;
  if(Object.keys(row).length!==5||row.schema!==1||row.recipe!==catalogRecipeId||
    typeof row.revision!=='number'||!Number.isSafeInteger(row.revision)||row.revision<1||
    typeof row.requirementId!=='string'||typeof row.sha256!=='string'||row.sha256.length!==64||!/^[0-9a-f]+$/.test(row.sha256))return null;
  const match=/^REQ-R([1-9][0-9]*)-L([1-9][0-9]{0,3})$/.exec(row.requirementId);
  if(!match||match[0]!==row.requirementId||match[1]!==String(row.revision)||Number(match[2])>8000)return null;
  return createCatalogReceipt(row.revision,row.requirementId,row.sha256);
 }catch{return null;}
}
