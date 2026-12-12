// Normalize only the two locally generated hex credentials after paired auth proof.
const fs=require('node:fs');const root='/data/lucy';
if(!fs.existsSync(root+'/.v042-offline-test-clone'))throw Error('Unmarked test clone');
const backup=root+'/.ktx-ui/v042-exported-credential-bytes';fs.mkdirSync(backup,{recursive:true,mode:0o700});
for(const name of ['doris','mysql']){
 const file=root+'/.ktx/secrets/uat-v042-'+name+'-reader-password';const old=fs.readFileSync(file);
 if(!/^[a-f0-9]{48}\r?\n$/.test(old.toString()))throw Error('Not an expected generated fixture credential');
 const keep=backup+'/'+name+'-reader';if(fs.existsSync(keep))throw Error('Refuse repeat normalization');
 fs.writeFileSync(keep,old,{mode:0o600,flag:'wx'});fs.chownSync(keep,10001,10001);
 fs.writeFileSync(file,old.toString().replace(/\r?\n$/,''),{mode:0o600});fs.chownSync(file,10001,10001);
}
console.log(JSON.stringify({normalizedGeneratedFiles:2,sourceExportUnchanged:true,normalization:'remove one trailing line ending after successful paired local authentication proof',productCodeChanged:false}));
