import {
  searchRestaurants, getMenu, addToCart, setCartItem, viewCart,
  previewOrder, placeOrder, trackOrder, cancelOrder
} from './commerce.mjs';

// Both transports run these functions with the authenticated user, never a caller-supplied user ID.
export function runTool(user,name,args={}){
  switch(name){
    case 'search_restaurants': return searchRestaurants(user,args);
    case 'get_menu': return getMenu(user,args.restaurant_id,args);
    case 'add_to_cart': {
      const {dish_id,quantity,action='add'}=args;
      if(action==='add')return addToCart(user,dish_id,quantity??1);
      if(action==='remove')return setCartItem(user,dish_id,0);
      if(action==='set'&&Number.isInteger(quantity)&&quantity>=1&&quantity<=50)
        return setCartItem(user,dish_id,quantity);
      throw new Error('Use add, remove or set with a quantity of 1 to 50.');
    }
    case 'view_cart': return viewCart(user);
    case 'preview_order': return previewOrder(user);
    case 'place_order': return placeOrder(user,args.confirmation_id,args.confirm_above_2000);
    case 'track_order': return trackOrder(user,args.order_id);
    case 'cancel_order': return cancelOrder(user,args.order_id);
    default: throw new Error('Unknown MCP tool');
  }
}
