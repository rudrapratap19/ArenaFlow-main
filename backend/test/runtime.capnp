using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "backend", worker = .backend) ]
);
const backend :Workerd.Worker = (
  modules = [(name = "runtime.js", esModule = embed "runtime.js")],
  compatibilityDate = "2025-06-01"
);
