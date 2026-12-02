import pkg from "../package.json";
import { getClientConfig } from "../app/config/client";
test("the static client reports its release and uses app-owned exports",()=>{
  expect(getClientConfig()).toMatchObject({version:"v"+pkg.version,isApp:true,buildMode:"export"});
});
