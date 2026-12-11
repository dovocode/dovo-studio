class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1257"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1257/Dovo-Server-Nightly-0.0.9-nightly.1257-macos-arm64.tar.gz"
      sha256 "3a5b861c318b4999e9289f80e936c3d84f1652b771df3b60198470eb879e03e0"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1257/Dovo-Server-Nightly-0.0.9-nightly.1257-linux-arm64.tar.gz"
      sha256 "35623f5cd4d4eb9c25578e7321f8e57bb36df6d5f84436b3fa825f33e9e5644a"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1257/Dovo-Server-Nightly-0.0.9-nightly.1257-linux-x64.tar.gz"
      sha256 "f946f664c6197b829972e608dcc5e8b981218d828789332bf58e07f70e93cbec"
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
