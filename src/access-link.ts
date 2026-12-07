export function accessCode(input:string, currentUrl:string):string {
  let link:URL
  try { link=new URL(input.trim()) }
  catch { throw new Error('受け取った実行委員専用リンクを、先頭から末尾まで貼り付けてください。') }
  const current=new URL(currentUrl)
  if(link.origin!==current.origin || link.pathname.replace(/\/$/,'')!==current.pathname.replace(/\/$/,'')) {
    throw new Error('このAVコントローラーの実行委員専用リンクを貼り付けてください。')
  }
  const code=new URLSearchParams(link.hash.slice(1)).get('av')
  if(!code?.trim())throw new Error('通常のサイトURLでは入れません。担当者から受け取った実行委員専用リンクを使ってください。')
  return code
}
