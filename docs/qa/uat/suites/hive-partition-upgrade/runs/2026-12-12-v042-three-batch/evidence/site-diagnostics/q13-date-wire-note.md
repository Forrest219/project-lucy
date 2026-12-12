# Q13 DATE 编码窄诊断

仅追加一次冻结Q13原请求（interactive、localhost MCP）及一次本机同投影、同谓词独立SELECT；没有修改配置，未保存原始日期值或业务行。

实际MCP单元格为带时区ISO字符串，独立SQL为DATE字面量。实际值是UTC午夜；日期前缀、规范DATE、UTC日及Asia/Shanghai日均与请求日一致，UTC午夜差值0小时、日期差0天。本次没有观察到日期退一天，旧摘要不匹配不能据此归为错误日期。

该结论只涉及单元格编码：MCP仍返回1行，原始SQL为2行；响应SQL保留GROUP BY和技术COUNT，原始重复次数丢失仍然成立，不能以DATE编码兼容把Q13改判通过。

完整布尔/类型/差值证据见q13-date-wire-probe.json；执行源码见q13-date-wire-probe.py。无在途调用。
