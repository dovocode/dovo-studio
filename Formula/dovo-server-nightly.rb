class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1292"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1292/Dovo-Server-Nightly-0.0.9-nightly.1292-macos-arm64.tar.gz"
      sha256 "ce325cf6cc5fb2ff6a793d48bb0f5ab278358e59d3140e0c121823eec7106d21"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1292/Dovo-Server-Nightly-0.0.9-nightly.1292-linux-arm64.tar.gz"
      sha256 "66897b15e2b4a79f8336a6bf0f2226520d29961e2b1898f143ecd2f230e1e2b3"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1292/Dovo-Server-Nightly-0.0.9-nightly.1292-linux-x64.tar.gz"
      sha256 "cf9c505423778d17ab8c3811e14f45fc2eb61637ee1eb3ac1c0a4e495bd74c0e"
    end
  end
  def install
    libexec.install Dir["*"]
    bin.install_symlink libexec/"bin/dovo-server-nightly"
  end
  def caveats
    <<~EOS
      Configure: dovo-server-nightly setup
      Start:     dovo-server-nightly start
      Pair:      dovo-server-nightly pair
      Finish active work and stop before upgrading, then start again.
      Data is stored in ~/.dovo by default and is never removed by uninstall.
      This formula does not register an automatic login service.
    EOS
  end
  test do
    assert_match "Usage:", shell_output("#{bin}/dovo-server-nightly --help")
  end
end
