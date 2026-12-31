// All portal launches use the installed Google Chrome. Only an explicit user
// request to open the site or finish verification may show a browser window.
export function chromeLaunchOptions(options={},input={}){
  return {...options,channel:'chrome',headless:input.interactive!==true};
}
