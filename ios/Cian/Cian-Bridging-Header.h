/* Swift から参照できる Rust の関数を、amber.h の 2 つの関数だけに限る。

   **読み込むヘッダーの名前は `amber.h` とする。** `amber-ffi` が出力するヘッダーは
   `amber.h` のため、別の名前（`cian.h` など）を書くと、ビルドが
   「'cian.h' file not found」で失敗するため。 */
#import "amber.h"
