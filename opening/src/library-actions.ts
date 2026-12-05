import {bridgeFetch} from './foobar';

export async function createZone(name:string) {
  const response=await bridgeFetch('library-zone?'+new URLSearchParams({name}),{method:'POST'});
  const result=await response.json() as {id:string};
  return result.id;
}

export async function importSongs(files:File[],connect:()=>Promise<void>,progress:(text:string)=>void) {
  const failed:string[]=[];
  for(const [i,file] of files.entries()) {
    progress('正在添加 '+(i+1)+' / '+files.length+' · '+file.name);
    try {
      await connect();
      await bridgeFetch('library-import?'+new URLSearchParams({name:file.name}),{method:'POST',body:file});
    } catch {failed.push(file.name);}
  }
  return failed;
}
