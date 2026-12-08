class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1216"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1216/Dovo-Server-Nightly-0.0.9-nightly.1216-macos-arm64.tar.gz"
      sha256 "2d0d80125fe473f01ff43077b59ac26248d137b1003713edce9a92a06cbc5001"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1216/Dovo-Server-Nightly-0.0.9-nightly.1216-linux-arm64.tar.gz"
      sha256 "8c2534cf92113bd1728615cc742f843d11483dcc44f1308d554a2e33ecd9b45a"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1216/Dovo-Server-Nightly-0.0.9-nightly.1216-linux-x64.tar.gz"
      sha256 "a62b95f61e45a10eb709982150cdd64c859f3e77dc7fdc0651e10bb9da77e096"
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
