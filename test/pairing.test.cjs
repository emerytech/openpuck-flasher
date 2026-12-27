const {test}=require('node:test');const assert=require('node:assert/strict');
const {plan,bonds,command,writeSetting}=require('../desktop/ui/pairing.js');
const record=name=>[1,2,3,4,5,6,7,8,...Array.from(Buffer.from(name.padEnd(16,'\0')))];
const empty=n=>Array.from({length:n},(_,slot)=>({slot,used:false,record:Array(24).fill(0)}));
test('pairing uses empty slots and preserves occupied slots',()=>{const p=empty(4),c=empty(2);p[0]={slot:0,used:true,record:record('OTHERCTRL')};c[0]={slot:0,used:true,record:[9,...record('OTHERPUCK').slice(1)]};const r=plan('PUCK','CTRL',p,c,[9,8,7,6,5,4,3,2]);assert.equal(r.puckSlot,1);assert.equal(r.controllerSlot,1);assert.deepEqual(p[0].record,record('OTHERCTRL'));});
test('full controller does not overwrite another pairing',()=>{const c=empty(2).map((x,i)=>({...x,used:true,record:record('OTHER'+i)}));assert.throws(()=>plan('PUCK','CTRL',empty(4),c,[1,2,3,4,5,6,7,8]),/occupied/);});
test('editable labels alone cannot authorize reuse of an occupied slot', () => {
  const p=empty(4), c=empty(2);
  p[2]={slot:2,used:true,record:record('CTRL')};
  c[1]={slot:1,used:true,record:[9,...record('PUCK').slice(1)]};
  for (const [rx,pad] of [[p,empty(2)],[empty(4),c],[p,c]]) {
    assert.throws(()=>plan('PUCK','CTRL',rx,pad,Array(8).fill(9)),/Advanced pairing/);
  }
});
test('one shared pairing preserves both renamed records and rejects duplicate matches', () => {
  const p=empty(4), c=empty(2);
  p[2]={slot:2,used:true,record:record('Kitchen')};
  c[1]={slot:1,used:true,record:record('Living room')};
  const r=plan('PUCK','CTRL',p,c);
  assert.equal(r.existing,true);
  assert.deepEqual([r.puckSlot,r.controllerSlot],[2,1]);
  assert.deepEqual([r.puckRecord,r.controllerRecord],[p[2].record,c[1].record]);
  p[0]={...p[2],slot:0};
  assert.throws(()=>plan('PUCK','CTRL',p,c),/Multiple matching/);
});
test('invalid bond export is rejected',()=>{assert.throws(()=>bonds(new Uint8Array(97)));const b=new Uint8Array(98);b[0]=1;b[1]=4;b.set(record('CTRL'),50);assert.equal(bonds(b)[2].used,true);});
test('feature framing excludes report ID when sending and accepts prefixed replies',async()=>{let sent;const device={async sendFeatureReport(id,b){sent=[id,...b];},async receiveFeatureReport(){return new DataView(Uint8Array.from([1,0xed,1,3]).buffer);}};assert.deepEqual(Array.from(await command(device,0xed,[1,2],true)),[3]);assert.deepEqual(sent.slice(0,5),[1,0xed,2,1,2]);});
test('controller readback mismatch stops pairing',async()=>{const device={async sendFeatureReport(){},async receiveFeatureReport(){return new DataView(Uint8Array.from([0xed,1,9]).buffer);}};await assert.rejects(writeSetting(device,[1],[3]),/did not match/);});
