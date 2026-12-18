import {LocalFailure,parseFolderHistory} from './core.ts';
import {parseSnapshot} from './snapshots.ts';

export async function parseNativeFolderPreview(data:unknown){
 if(data===null)return null;
 if(!data||typeof data!=='object'||!('latestRaw' in data)||typeof data.latestRaw!=='string'
  ||!('skipped' in data)||typeof data.skipped!=='number'||!Number.isSafeInteger(data.skipped)||data.skipped<0)
  throw new LocalFailure('INVALID','No se pudo verificar el historial de la carpeta.');
 const snapshot=await parseSnapshot(data.latestRaw);
 const history=parseFolderHistory('entries' in data?data.entries:undefined,snapshot.sourceRevision);
 const latest=history.at(-1)!;
 if(latest.revision!==snapshot.sourceRevision||latest.savedAt!==snapshot.savedAt)
  throw new LocalFailure('INVALID','La última copia no coincide con el historial.');
 return {snapshot,history,skipped:data.skipped};
}
