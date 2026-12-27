import type { DmsFrontendModule } from "#dms/frontend-module";
import ProtocolGate from "./app/ProtocolGate.vue";
import { announceToServer, askServer, protocolOptions } from "./app/protocol";

const frontendModule: DmsFrontendModule = {
  setup(sdk) {
    const options = protocolOptions(sdk.options);
    sdk.registerPlugin(askServer(options), { enforce: "pre" });
    sdk.registerPlugin(announceToServer(options), {
      enforce: "pre",
      clientOnly: true,
    });
    sdk.registerAppWrapper(ProtocolGate);
  },
};

export default frontendModule;
