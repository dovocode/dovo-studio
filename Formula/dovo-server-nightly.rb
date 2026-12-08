class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1222"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1222/Dovo-Server-Nightly-0.0.9-nightly.1222-macos-arm64.tar.gz"
      sha256 "91b75f983f5387da502679875efe8f96e73503202c7bc4a452ccafcd9b49a24e"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1222/Dovo-Server-Nightly-0.0.9-nightly.1222-linux-arm64.tar.gz"
      sha256 "b33f91a6c1b2e391681ba862cc40e635ad0583fd363dc82bc7923db06de21fef"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1222/Dovo-Server-Nightly-0.0.9-nightly.1222-linux-x64.tar.gz"
      sha256 "2470f633ea47a00586dd2b7494af8bfad2664887c57f330ace86bdfbce352b68"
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
