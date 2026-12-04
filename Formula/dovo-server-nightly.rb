class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1164"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1164/Dovo-Server-Nightly-0.0.9-nightly.1164-macos-arm64.tar.gz"
      sha256 "635a20b1d9ba955a70e9bddc42273a714fead5b19ba08365eb50d8f4868f9e61"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1164/Dovo-Server-Nightly-0.0.9-nightly.1164-linux-arm64.tar.gz"
      sha256 "8099d7ce107bff6ab918cab6f0cdbaee8b8b12907449f9d1de97ec8a1b4753c4"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1164/Dovo-Server-Nightly-0.0.9-nightly.1164-linux-x64.tar.gz"
      sha256 "af3d3dc00ac27b479f9fe4aaa4ceebf5370885467382f74ec3175c5c12d755e1"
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
