import { createClient } from '@supabase/supabase-js';
import { mkdir, writeFile } from 'node:fs/promises';
const client=createClient(process.env.SUPABASE_URL||process.env.VITE_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY);
const tables=['products','product_variants','inventory_units','inventory_events','inventory_barcode_series','inventory_purchases','inventory_purchase_lines','inventory_purchase_links','warehouse_operations','warehouse_staff','orders','order_items','order_checkouts','checkout_drafts'];
const dir=process.argv[2]; if(!dir)throw Error('Provide private backup directory');
await mkdir(dir,{recursive:true,mode:0o700});
for(const table of tables){let rows=[]; for(let offset=0;;offset+=500){const {data,error}=await client.from(table).select('*').range(offset,offset+499);if(error)throw Error(table+': '+error.message);rows.push(...data);if(data.length<500)break;}await writeFile(`${dir}/${table}.json`,JSON.stringify(rows),{mode:0o600});console.log(table,rows.length);}
