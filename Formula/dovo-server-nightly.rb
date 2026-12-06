class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1185"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1185/Dovo-Server-Nightly-0.0.9-nightly.1185-macos-arm64.tar.gz"
      sha256 "4bf44b2881c67a988ddd8750a4890a5abc66e162ac5d5f3f969f186bcbe99d7e"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1185/Dovo-Server-Nightly-0.0.9-nightly.1185-linux-arm64.tar.gz"
      sha256 "6613781cdd62c414f4a43d973973c5d47490450cd4318bba51cfb2f3a6858f09"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1185/Dovo-Server-Nightly-0.0.9-nightly.1185-linux-x64.tar.gz"
      sha256 "6ed820f988482d596e2e3500f70ea353e84e0154ffd70cbfafb522058e6b8a48"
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
