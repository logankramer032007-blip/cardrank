// Optional Cloudflare Worker. Deploy only with eBay Marketplace Insights approval
// and a server-side credential. No active-listing search or scraping fallback.
export default {
 async fetch(request, env) {
  const origin=env.ALLOWED_ORIGIN;
  const cors={'Access-Control-Allow-Origin':origin||'https://logankramer032007-blip.github.io','Vary':'Origin','Content-Type':'application/json','Cache-Control':'no-store'};
  const send=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:cors});
  if(request.method!=='GET')return send({error:'Method not allowed'},405);
  if(request.headers.get('Origin')!==origin)return send({error:'Origin not allowed'},403);
  if(!env.EBAY_ACCESS_TOKEN||!env.EBAY_CATEGORY_ID)return send({error:'Approved eBay data access is not configured'},503);
  const u=new URL(request.url),q=u.searchParams.get('q')?.trim(),grade=u.searchParams.get('grade');
  if(!q||q.length>180||!['Raw','PSA 7','PSA 8','PSA 9','PSA 10'].includes(grade))return send({error:'Invalid search'},400);
  const params=new URLSearchParams({q,category_ids:env.EBAY_CATEGORY_ID,limit:'50'});
  const api=await fetch('https://api.ebay.com/buy/marketplace_insights/v1_beta/item_sales/search?'+params,{headers:{Authorization:'Bearer '+env.EBAY_ACCESS_TOKEN,'X-EBAY-C-MARKETPLACE-ID':'EBAY_US'},signal:AbortSignal.timeout(15000)}).catch(()=>null);
  if(!api?.ok)return send({error:'eBay sold feed unavailable or access not approved'},502);
  const data=await api.json();
  let sales=(data.itemSales||[]).filter(s=>s.lastSoldPrice?.currency==='USD'&&Number(s.lastSoldPrice.value)>0&&s.lastSoldDate&&s.itemWebUrl&&s.title).map(s=>({price:Number(s.lastSoldPrice.value),date:s.lastSoldDate.slice(0,10),url:s.itemWebUrl,title:s.title,condition:s.condition||'',source:'eBay Marketplace Insights'}));
  sales=sales.filter(s=>!(/\b(lot|bundle|proxy|reprint|replica|custom)\b/i.test(s.title))&&(grade==='Raw'?!/\b(PSA|BGS|CGC|graded|slab|SGC|ACE)\b/i.test(s.title):new RegExp('\\bPSA\\s*'+grade.split(' ')[1]+'\\b','i').test(s.title)));
  return send({sales:sales.sort((a,b)=>b.date.localeCompare(a.date))});
 }
};
