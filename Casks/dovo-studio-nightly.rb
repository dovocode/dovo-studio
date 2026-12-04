cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1167"
  sha256 "346f51c7aeeded2ee4e6e50b64f8971cee08056bfde47517351f10dc13b70ce2"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1167/Dovo-Studio-Nightly-0.0.9-nightly.1167-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
