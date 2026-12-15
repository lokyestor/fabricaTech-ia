import type {LocalProject} from './core.ts';

export const maxSpecRows=100;
export const requirementKinds={feature:'Función',quality:'Calidad',data:'Datos',constraint:'Restricción'} as const;
export type RequirementKind=keyof typeof requirementKinds;
export type Classification={line:number;kind:RequirementKind};
export type SpecReview={schema:1;revision:number;confirmedAt:string;lines:number[];classifications?:Classification[]};
export function parseClassifications(input:unknown,lines:readonly number[]):Classification[]|null{
 if(input===undefined)return [];
 if(!Array.isArray(input)||input.length>lines.length)return null;
 const selected=new Set(lines),result:Classification[]=[];
 let previous=0;
 for(const row of input){
  if(!row||typeof row!=='object'||Object.keys(row).length!==2||!Number.isSafeInteger(row.line)||row.line<=previous
   ||!selected.has(row.line)||typeof row.kind!=='string'||!Object.hasOwn(requirementKinds,row.kind))return null;
  previous=row.line;
  result.push({line:row.line,kind:row.kind});
 }
 return result;
}

export function candidateRequirements(text:string){
 return text.replace(/\r\n?/g,'\n').split('\n').flatMap((raw,i)=>{
  const text=raw.trim();
  return text?[{line:i+1,text}]:[];
 });
}
export function isSpecSelection(text:string,lines:readonly number[]){
 const rows=candidateRequirements(text);
 if(rows.length>maxSpecRows||!lines.length||lines.length>rows.length)return false;
 const available=new Set(rows.map(row=>row.line));
 return lines.every((line,i)=>Number.isSafeInteger(line)&&available.has(line)&&(i===0||lines[i-1]<line));
}
export function confirmedSpec(project:LocalProject){
 const review=project.specReview;
 if(!review||review.revision!==project.revision||!isSpecSelection(project.brief.requirements,review.lines))return null;
 const selected=new Set(review.lines);
 const requirements=candidateRequirements(project.brief.requirements).filter(row=>selected.has(row.line)).map(row=>({
  id:'REQ-R'+project.revision+'-L'+row.line,text:row.text,definitionLine:row.line
 }));
 const {name,idea,audience,platform,requirementsOrigin}=project.brief;
 return {schema:1,kind:'fabricatech.project.spec',projectId:project.id,revision:project.revision,confirmedAt:review.confirmedAt,
  name,idea,audience,platform,...(requirementsOrigin?{importReference:requirementsOrigin}:{}),requirements};
}
