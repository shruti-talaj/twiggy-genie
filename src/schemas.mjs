const str={type:'string'}, num={type:'number'}, int={type:'integer'}, bool={type:'boolean'};
const array=items=>({type:'array',items});
const object=properties=>({type:'object',properties,required:Object.keys(properties)});
const restaurant={id:str,name:str,city:str,cuisine:str,rating:num,is_open:bool};
const dish={price:num,veg_type:str,spice_level:int,allergens:array(str),delivery_eta_minutes:int,restaurant_id:str};
const item=object({...dish,dish_id:str,dish_name:str,restaurant_name:str,quantity:int});
const totals={user_id:str,items:array(item),subtotal:num,total:num};
const cart=object({...totals,currency:str});
const order=object({...totals,id:str,created_at:str,status:str,history:array(object({status:str,at:str}))});

export const outputs={
  search_restaurants:object({restaurants:array(object({...restaurant,delivery_eta_minutes:int,eligible_dish_count:int}))}),
  get_menu:object({restaurant:object(restaurant),dishes:array(object({...dish,id:str,name:str,jain_friendly:bool,prep_minutes:int,rating:num}))}),
  add_to_cart:cart,view_cart:cart,
  preview_order:object({confirmation_id:str,expires_in_seconds:int,cart,total:num,currency:str,requires_extra_confirmation:bool}),
  place_order:order,track_order:order,cancel_order:order
};

export function validateInput(tool,args){
  if(!tool) throw new Error('Unknown MCP tool');
  const {required=[],properties}=tool.inputSchema;
  if(!args||typeof args!=='object'||Array.isArray(args))throw new Error('Expected an arguments object');
  for(const key of required)if(!Object.hasOwn(args,key))throw new Error('Missing '+key);
  for(const [key,value] of Object.entries(args)){
    if(!Object.hasOwn(properties,key))throw new Error('Unknown argument: '+key);
    const {type,minimum,maximum}=properties[key];
    if((type==='integer'?!Number.isInteger(value):typeof value!==type)||
       (type==='string'&&!value.trim())||value<minimum||value>maximum)
      throw new Error('Invalid '+key);
  }
}
