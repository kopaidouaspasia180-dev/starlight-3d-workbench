// 合并同时到达的同一项工作。失败后释放键，下一次由用户重新发起。
export function sharePending<A extends unknown[],T>(key:(...args:A)=>string,work:(...args:A)=>Promise<T>){
  const pending=new Map<string,Promise<T>>()
  return (...args:A)=>{
    const id=key(...args)
    let job=pending.get(id)
    if(!job){
      job=Promise.resolve().then(()=>work(...args)).finally(()=>pending.delete(id))
      pending.set(id,job)
    }
    return job
  }
}
