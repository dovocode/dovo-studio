class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1214"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1214/Dovo-Server-Nightly-0.0.9-nightly.1214-macos-arm64.tar.gz"
      sha256 "bb5c00f69fd7f7680c4484d3cf0c63771dc3d7246b71216cc2c22c2bfdd474a5"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1214/Dovo-Server-Nightly-0.0.9-nightly.1214-linux-arm64.tar.gz"
      sha256 "192d1b2787f946501652abb6239f20b8966ec2b028822014c3dab9228f8b3913"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1214/Dovo-Server-Nightly-0.0.9-nightly.1214-linux-x64.tar.gz"
      sha256 "1cdf9ef7397a2720a6d787b46b9e3930e0089b2e3d58ca5c33496dbf5f792d70"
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
