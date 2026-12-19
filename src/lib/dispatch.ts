export type Report={role:string;task:string;status:string;time:number}
export const reportKey=(workspace:string)=>'starlight:reports:'+workspace
export function reports(workspace:string):Report[]{
  try{return JSON.parse(localStorage.getItem(reportKey(workspace))||'[]')}catch{return []}
}
export function report(workspace:string,role:string,task:string,status:string){
  const prior=reports(workspace).filter(r=>r.role!==role||r.task!==task)
  try{localStorage.setItem(reportKey(workspace),JSON.stringify([{role,task,status,time:Date.now()},...prior].slice(0,100)))}catch{return}
  window.dispatchEvent(new Event('starlight-report'))
}
