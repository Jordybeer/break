import assert from 'node:assert/strict';
import test from 'node:test';
import {PushApiError,pushApiError,pushErrorReport,readPushErrors,recordPushError} from '../src/push-diagnostics';

test('copies permission and safe error stages without device identifiers or raw error text',async()=>{
 const values=new Map<string,string>();
 const storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value)}};
 const sync=await pushApiError(Response.json({error:'registration_read',endpoint:'private-device',credential:'private-auth'},{status:503}));
 recordPushError(storage,'sync',sync,1000);
 recordPushError(storage,'sync',sync,2000);
 recordPushError(storage,'settings_test',new PushApiError(503,'provider_rejected',429),3000);
 recordPushError(storage,'probe_status',await pushApiError(Response.json({error:'private-raw-body'},{status:503})),4000);
 const entries=readPushErrors(storage),report=pushErrorReport(entries,'granted',503);
 assert.equal(entries.length,3);
 assert.match(report,/Meldingstoestemming: toegestaan/);
 assert.match(report,/1970-01-01T00:00:02.000Z · Gewone meldingen inplannen · HTTP 503 · registration_read/);
 assert.match(report,/Test vanuit Instellingen · HTTP 503 · provider_rejected · pushdienst HTTP 429/);
 assert.match(report,/Teststatus opvragen · HTTP 503 · unknown/);
 assert.doesNotMatch(report,/private-|eerder vastgelegd/);
 assert.doesNotMatch(pushErrorReport([],'granted','private-legacy' as never),/private-/);
});
