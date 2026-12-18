class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1350"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1350/Dovo-Server-Nightly-0.0.9-nightly.1350-macos-arm64.tar.gz"
      sha256 "7d73ce6b5f90aa7d78b150b07a165814169099844688f6a2f06c00d78ffef88d"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1350/Dovo-Server-Nightly-0.0.9-nightly.1350-linux-arm64.tar.gz"
      sha256 "4ff38fa25cc8232a20d52c7bb43364ca5f46258f43dc72d5b3d5e830fcece0fb"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1350/Dovo-Server-Nightly-0.0.9-nightly.1350-linux-x64.tar.gz"
      sha256 "fb7380ebe324403038603c2892be6b0131396f3c725cf8147c754fe6e2c6ba78"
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
