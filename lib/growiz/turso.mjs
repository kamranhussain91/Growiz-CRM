import {createClient} from '@libsql/client';
export function tursoDatabase(url,authToken){
 const client=createClient({url,authToken});
 function prepare(sql){
  return {bind:(...args)=>{
   const statement={sql,args};
   return {statement,first:async()=>(await client.execute(statement)).rows[0],all:async()=>({results:(await client.execute(statement)).rows}),run:async()=>({meta:{changes:(await client.execute(statement)).rowsAffected}})};
  }};
 }
 return {client,prepare,batch:commands=>client.batch(commands.map(c=>c.statement),'write')};
}
