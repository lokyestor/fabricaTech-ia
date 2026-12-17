import {LocalFailure} from './core.ts';

export type DefinitionClonePlan={
 snapshotCount:number;
 revisionCount:number;
 latestRevision:number;
 snapshotBytes:number;
 requiredBytes:number;
 availableBytes:number;
 inventorySha256:string;
};

const integer=(value:unknown,min:number,max=Number.MAX_SAFE_INTEGER):value is number=>
 typeof value==='number'&&Number.isSafeInteger(value)&&value>=min&&value<=max;

export function parseDefinitionClonePreview(value:unknown):DefinitionClonePlan|null{
 if(value===null)return null;
 const invalid=()=>new LocalFailure('INVALID','No se pudo verificar la vista previa de la copia.');
 if(!value||typeof value!=='object'||Array.isArray(value))throw invalid();
 const {snapshotCount,revisionCount,latestRevision,snapshotBytes,requiredBytes,availableBytes,inventorySha256}=
  value as Record<string,unknown>;
 if(Object.keys(value).length!==7||!integer(snapshotCount,1,256)||!integer(revisionCount,1,snapshotCount)||
    !integer(latestRevision,revisionCount)||!integer(snapshotBytes,1,256*96*1024)||
    !integer(requiredBytes,snapshotBytes+1024*1024)||!integer(availableBytes,requiredBytes)||
    typeof inventorySha256!=='string'||inventorySha256.length!==64||!/^[0-9a-f]+$/.test(inventorySha256))
  throw invalid();
 return {snapshotCount,revisionCount,latestRevision,snapshotBytes,requiredBytes,availableBytes,inventorySha256};
}
