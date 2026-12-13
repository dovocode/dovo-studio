class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1289"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1289/Dovo-Server-Nightly-0.0.9-nightly.1289-macos-arm64.tar.gz"
      sha256 "9f01e6cef1111e44dd1355203fe38b562152aebb9bd413e76317f0193502cc6d"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1289/Dovo-Server-Nightly-0.0.9-nightly.1289-linux-arm64.tar.gz"
      sha256 "36aa0dc32cbca22eec1efb0324cef8ea68d064ecec284c5144bafba18744eca4"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1289/Dovo-Server-Nightly-0.0.9-nightly.1289-linux-x64.tar.gz"
      sha256 "b1c1354b93ace46a6858ea8ba88626d3ff6285a843aa8d10224f053a92350d4a"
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
